// Joiner / mover / leaver / rehire for one lab person ("Jordan Lee"), on Keycloak (offline) or Entra ID (Graph).
// Each step changes the directory, the Kerberos principal, the SCIM record and the RBAC map the way an
// identity-lifecycle process would, then `inspect()` shows what every protocol would see next.
import { randomBytes } from 'node:crypto';
import { cfg } from '../config.ts';
import { getDb } from '../db.ts';
import type { Identity } from '../identity.ts';
import { evaluate, getPolicy, setPolicy } from '../rbac.ts';
import { createResource, deleteResource, getResource, listResources, saveResource, type StoredResource } from '../scim/store.ts';
import { getSetting, setSetting } from '../settings.ts';
import { trace } from '../trace.ts';
import { kdc } from '../kerberos/routes.ts';
import { adminStatus } from '../entra-admin/auth.ts';
import { GRAPH, GuardError, graph, graphList, isLabTestUser } from '../entra-admin/graph.ts';
import { labObjects } from '../entra-admin/setup.ts';
import { testUserBody, testUserUpn } from '../entra-admin/blueprint.ts';
import { KeycloakError, effectiveRealmRoles, ensureGroup, findUser, kc, networkCause, setGroupRoles, userGroups, userSessions } from './keycloak.ts';
import { assignWithRetry, assertLabGroup, ensureAppRoles, ensureLabGroup, entraRolesOf, groupNickname, isLabGroup } from './entra.ts';
import { getRoleModel, ruleFor, type BirthrightRule, type RoleModel } from './rolemodel.ts';

export type Target = 'keycloak' | 'entra';
export type Stage = 'none' | 'joined' | 'moved' | 'left' | 'rehired';
export type StepId = 'joiner' | 'mover' | 'leaver' | 'rehire' | 'cleanup';

export type JmlState = {
  target: Target;
  stage: Stage;
  department?: string;
  username: string;
  displayName: string;
  password?: string;
  directoryId?: string;
  scimId?: string;
  kerberos: string;
  history: Array<{ at: string; step: string; summary: string }>;
};

const PERSON = { first: 'Jordan', last: 'Lee' };
const KRB = { keycloak: 'jordan-kc', entra: 'jordan-entra' } as const;
const SCIM_SCHEMAS = ['urn:ietf:params:scim:schemas:core:2.0:User', 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'];
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';

export const STEPS: Array<{ id: StepId; label: string; needs: Stage[] }> = [
  { id: 'joiner', label: 'Joiner', needs: ['none'] },
  { id: 'mover', label: 'Mover', needs: ['joined', 'moved', 'rehired'] },
  { id: 'leaver', label: 'Leaver', needs: ['joined', 'moved', 'rehired'] },
  { id: 'rehire', label: 'Rehire', needs: ['left'] },
  { id: 'cleanup', label: 'Clean up', needs: ['joined', 'moved', 'left', 'rehired'] },
];

function blank(target: Target): JmlState {
  return { target, stage: 'none', username: target === 'keycloak' ? 'kc-jml' : '', displayName: `${PERSON.first} ${PERSON.last}`, kerberos: KRB[target], history: [] };
}

export function getState(target: Target): JmlState {
  return getSetting<JmlState | null>(`jml.${target}`, null) ?? blank(target);
}

function save(s: JmlState) {
  setSetting(`jml.${s.target}`, s);
}

/** 16 characters valid for Keycloak, the MIT KDC (no ? or @) and the Entra complexity rules. */
export function jmlPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '-+=#'];
  const b = randomBytes(16);
  const chars = [...b].map((x, i) => {
    const set = sets[i < 4 ? i : x % 3]!;
    return set[x % set.length]!;
  });
  return chars.sort(() => 0.5 - Math.random()).join('');
}

const modelRoles = (m: RoleModel) => m.roles.map((r) => r.value);

function requireRule(m: RoleModel, department: string | undefined): BirthrightRule {
  const rule = department ? ruleFor(m, department) : undefined;
  if (!rule) throw Object.assign(new Error(`No birthright rule for department "${department ?? ''}". Define it in the role model.`), { status: 400 });
  return rule;
}

type Log = (summary: string) => void;

// ---------------------------------------------------------------- shared: Kerberos, SCIM, RBAC map, lab sessions

/** A KDC agent call that turns "fetch failed" into a 503 naming the cause. */
async function kdcCall(path: string, init?: { method?: string; body?: unknown }) {
  try {
    return await kdc(path, init);
  } catch (e) {
    throw Object.assign(new Error(`The KDC agent is not reachable (${networkCause(e)}). Is the Kerberos stack running? docker compose ps`), { status: 503 });
  }
}

async function kerberosUpsert(principal: string, password: string, roles: string[], log: Log) {
  await kdcCall('/principals', { method: 'DELETE', body: { name: principal } }).catch(() => undefined);
  const r = await kdcCall('/principals', { method: 'POST', body: { name: principal, password } });
  if (r.status !== 200) throw new Error(`KDC: ${r.json.error ?? r.status}`);
  setKerberosRoles(principal, roles);
  log(`Kerberos principal ${principal}@${cfg().krb.realm} created; the service maps it to ${roles.join(', ') || 'no roles'}`);
}

async function kerberosLock(principal: string, locked: boolean, log: Log) {
  const r = await kdcCall('/principals/lock', { method: 'POST', body: { name: principal, locked } });
  if (r.status !== 200) throw new Error(`KDC: ${r.json.error ?? r.status}`);
  log(locked ? `Kerberos principal ${principal} locked (-allow_tix): the KDC refuses new tickets` : `Kerberos principal ${principal} unlocked (+allow_tix)`);
}

function setKerberosRoles(principal: string, roles: string[] | null) {
  const p = getPolicy();
  const key = `${principal}@${cfg().krb.realm}`;
  if (roles?.length) p.kerberosRoleMap[key] = roles;
  else delete p.kerberosRoleMap[key];
  setPolicy(p);
}

function scimUser(s: JmlState): StoredResource | undefined {
  return (s.scimId ? getResource('User', s.scimId) : undefined) ?? listResources('User').find((u) => u.data.userName === s.username);
}

function scimEnsureGroup(name: string) {
  return listResources('Group').find((g) => g.data.displayName === name) ?? createResource('Group', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: name, members: [] });
}

/** Writes the SCIM record the way a provisioning engine would (create / update / deactivate), plus group membership. */
function scimSync(s: JmlState, m: RoleModel, opts: { active: boolean; department?: string; roles: string[]; group?: string }, log: Log) {
  const data = {
    schemas: SCIM_SCHEMAS,
    userName: s.username,
    externalId: s.directoryId,
    name: { givenName: PERSON.first, familyName: PERSON.last },
    displayName: s.displayName,
    active: opts.active,
    emails: [{ value: s.username, type: 'work', primary: true }],
    roles: opts.roles.map((value) => ({ value })),
    [ENTERPRISE]: { department: opts.department ?? '' },
  };
  const existing = scimUser(s);
  const u = existing ? saveResource(existing, { ...existing.data, ...data }) : createResource('User', data);
  s.scimId = u.id;
  const groupNames = m.rules.map((r) => r.group);
  for (const g of listResources('Group').filter((x) => groupNames.includes(x.data.displayName))) {
    const members = (g.data.members ?? []) as Array<{ value: string; display?: string }>;
    const want = g.data.displayName === opts.group;
    const has = members.some((x) => x.value === u.id);
    if (want && !has) saveResource(g, { ...g.data, members: [...members, { value: u.id, display: s.username }] });
    if (!want && has) saveResource(g, { ...g.data, members: members.filter((x) => x.value !== u.id) });
  }
  if (opts.group) {
    const g = scimEnsureGroup(opts.group);
    const members = (g.data.members ?? []) as Array<{ value: string }>;
    if (!members.some((x) => x.value === u.id)) saveResource(g, { ...g.data, members: [...members, { value: u.id, display: s.username }] });
  }
  log(`SCIM ${existing ? 'PATCH' : 'POST'} /Users: active=${opts.active}, roles ${opts.roles.join(', ') || '(none)'}${opts.group ? `, member of ${opts.group}` : ''} (TrustBench acts as the provisioning engine here)`);
}

function matchesPerson(s: JmlState, i: Identity) {
  const c = i.claims as Record<string, unknown>;
  const conns = s.target === 'keycloak' ? ['keycloak', 'keycloak-saml'] : ['entra', 'entra-saml'];
  if (!conns.includes(i.connection)) return false;
  const u = s.username.toLowerCase();
  return [i.subject, i.email, c.preferred_username, c.upn, c.oid, c.email].some((v) => typeof v === 'string' && (v.toLowerCase() === u || (!!s.directoryId && v === s.directoryId)));
}

/** TrustBench browser sessions that hold this person's identity (and the roles they had when they signed in). */
export function labSessionsFor(s: JmlState) {
  const rows = getDb().prepare('SELECT sid, data FROM sessions WHERE expires > ?').all(Date.now()) as Array<{ sid: string; data: string }>;
  const out: Array<{ sid: string; key: string; roles: string[]; signedInAt: string }> = [];
  for (const r of rows) {
    try {
      const d = JSON.parse(r.data);
      for (const i of Object.values((d.identities ?? {}) as Record<string, Identity>)) if (matchesPerson(s, i)) out.push({ sid: r.sid.slice(0, 8), key: i.key, roles: i.roles, signedInAt: i.signedInAt });
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Removes the person's identities from every TrustBench session: what back-channel logout would do. */
function endLabSessions(s: JmlState, log: Log) {
  const db = getDb();
  const rows = db.prepare('SELECT sid, data FROM sessions').all() as Array<{ sid: string; data: string }>;
  let n = 0;
  for (const r of rows) {
    try {
      const d = JSON.parse(r.data);
      const ids = (d.identities ?? {}) as Record<string, Identity>;
      const keep = Object.fromEntries(Object.entries(ids).filter(([, i]) => !matchesPerson(s, i)));
      if (Object.keys(keep).length !== Object.keys(ids).length) {
        n += Object.keys(ids).length - Object.keys(keep).length;
        db.prepare('UPDATE sessions SET data = ? WHERE sid = ?').run(JSON.stringify({ ...d, identities: keep }), r.sid);
      }
    } catch {
      /* skip */
    }
  }
  log(n ? `Ended ${n} TrustBench session(s) of ${s.username} (what OIDC back-channel logout would trigger)` : 'No TrustBench sessions to end');
}

// ---------------------------------------------------------------- Keycloak

async function kcEnsureRule(rule: BirthrightRule, m: RoleModel) {
  const g = await ensureGroup(rule.group);
  await setGroupRoles(g.id, rule.roles, modelRoles(m));
  return g;
}

async function kcSetGroup(userId: string, m: RoleModel, rule: BirthrightRule | null, log: Log) {
  const names = m.rules.map((r) => r.group);
  for (const g of await userGroups(userId)) if (names.includes(g.name) && g.name !== rule?.group) {
    await kc('DELETE', `/users/${userId}/groups/${g.id}`);
    log(`Keycloak: removed from group ${g.name}`);
  }
  if (rule) {
    const g = await kcEnsureRule(rule, m);
    await kc('PUT', `/users/${userId}/groups/${g.id}`);
    log(`Keycloak: member of ${g.name} → realm roles ${rule.roles.join(', ')}`);
  }
}

const keycloakSteps: Record<StepId, (s: JmlState, m: RoleModel, dept: string | undefined, log: Log) => Promise<void>> = {
  async joiner(s, m, dept, log) {
    const rule = requireRule(m, dept);
    const stale = await findUser(s.username);
    if (stale) await kc('DELETE', `/users/${stale.id}`);
    s.password = jmlPassword();
    s.directoryId = await kc<string>('POST', '/users', {
      username: s.username,
      enabled: true,
      firstName: PERSON.first,
      lastName: PERSON.last,
      email: `${s.username}@trustbench.test`,
      emailVerified: true,
      requiredActions: [],
      credentials: [{ type: 'password', value: s.password, temporary: false }],
    });
    log(`Keycloak: user ${s.username} created (${rule.department})`);
    await kcSetGroup(s.directoryId, m, rule, log);
    s.department = rule.department;
    await kerberosUpsert(s.kerberos, s.password, rule.roles, log);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async mover(s, m, dept, log) {
    const rule = requireRule(m, dept);
    if (rule.department === s.department) throw Object.assign(new Error(`${s.displayName} is already in ${rule.department}. Pick another department.`), { status: 400 });
    await kcSetGroup(s.directoryId!, m, rule, log);
    s.department = rule.department;
    setKerberosRoles(s.kerberos, rule.roles);
    log(`Kerberos role map: ${s.kerberos} → ${rule.roles.join(', ')}`);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async leaver(s, m, _dept, log) {
    await kc('PUT', `/users/${s.directoryId}`, { enabled: false });
    log('Keycloak: account disabled');
    await kc('POST', `/users/${s.directoryId}/logout`);
    log('Keycloak: all SSO sessions of the user ended (POST /users/{id}/logout)');
    await kcSetGroup(s.directoryId!, m, null, log);
    await kerberosLock(s.kerberos, true, log);
    setKerberosRoles(s.kerberos, null);
    scimSync(s, m, { active: false, department: s.department, roles: [] }, log);
    endLabSessions(s, log);
  },
  async rehire(s, m, dept, log) {
    const rule = requireRule(m, dept ?? s.department);
    await kc('PUT', `/users/${s.directoryId}`, { enabled: true });
    log('Keycloak: account enabled again (same user, same password)');
    await kcSetGroup(s.directoryId!, m, rule, log);
    s.department = rule.department;
    await kerberosLock(s.kerberos, false, log);
    setKerberosRoles(s.kerberos, rule.roles);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async cleanup(s, _m, _dept, log) {
    const u = await findUser(s.username);
    if (u) await kc('DELETE', `/users/${u.id}`);
    log('Keycloak: user deleted');
  },
};

// ---------------------------------------------------------------- Entra ID

function requireEntra() {
  if (!adminStatus().signedIn) throw Object.assign(new Error('Connect an Entra admin first (Entra ID admin page).'), { status: 401 });
  const o = labObjects();
  if (!o?.web?.servicePrincipalId || !o.saml) throw Object.assign(new Error('Set up the TrustBench apps in Entra first (Entra ID admin → Set up everything).'), { status: 400 });
  return o;
}

async function entraSetGroup(userId: string, m: RoleModel, rule: BirthrightRule | null, log: Log) {
  const nicks = m.rules.map((r) => groupNickname(r.group));
  const memberOf = await graphList<any>(`/users/${userId}/memberOf/microsoft.graph.group?$select=id,displayName,mailNickname,description`, { quiet: true });
  for (const g of memberOf.filter((x) => isLabGroup(x) && nicks.includes(x.mailNickname))) {
    if (rule && g.mailNickname === groupNickname(rule.group)) continue;
    await assertLabGroup(g.id);
    await graph('DELETE', `/groups/${g.id}/members/${userId}/$ref`);
    log(`Entra: removed from ${g.displayName}`);
  }
  if (rule) {
    const g = await ensureLabGroup(rule);
    if (!memberOf.some((x) => x.id === g.id)) {
      await graph('POST', `/groups/${g.id}/members/$ref`, { '@odata.id': `${GRAPH}/directoryObjects/${userId}` }, { waitForReplication: true });
    }
    log(`Entra: member of ${g.displayName}`);
  }
}

/** Direct app role assignments on the web and SAML apps (work without Entra ID P1). */
async function entraSetRoles(userId: string, m: RoleModel, roles: string[], log: Log) {
  const o = requireEntra();
  await ensureAppRoles(o.web!.objectId, m.roles);
  await ensureAppRoles(o.saml!.objectId, m.roles);
  const sps = [o.web!.servicePrincipalId!, o.saml!.servicePrincipalId];
  const current = (await graphList<any>(`/users/${userId}/appRoleAssignments?$top=999`, { quiet: true })).filter((a) => sps.includes(a.resourceId));
  for (const sp of sps) {
    const spObj = await graph('GET', `/servicePrincipals/${sp}?$select=id,appRoles`, undefined, { quiet: true });
    const valueOf = (id: string) => spObj.appRoles?.find((r: any) => r.id === id)?.value;
    for (const a of current.filter((x) => x.resourceId === sp && !roles.includes(valueOf(x.appRoleId)))) await graph('DELETE', `/users/${userId}/appRoleAssignments/${a.id}`);
    for (const r of roles) await assignWithRetry(sp, userId, r);
  }
  log(roles.length ? `Entra: assigned ${roles.join(', ')} on TrustBench - web and TrustBench - SAML (direct assignment)` : 'Entra: app role assignments removed');
}

async function defaultDomain() {
  const org = await graph('GET', '/organization?$select=verifiedDomains', undefined, { quiet: true });
  const d = org?.value?.[0]?.verifiedDomains ?? [];
  return String((d.find((x: any) => x.isDefault) ?? d[0])?.name ?? '');
}

const entraSteps: Record<StepId, (s: JmlState, m: RoleModel, dept: string | undefined, log: Log) => Promise<void>> = {
  async joiner(s, m, dept, log) {
    requireEntra();
    const rule = requireRule(m, dept);
    const domain = await defaultDomain();
    s.username = testUserUpn('jml', domain);
    const stale = await graph('GET', `/users/${encodeURIComponent(s.username)}?$select=id,userPrincipalName,companyName`, undefined, { quiet: true }).catch(() => null);
    if (stale && !isLabTestUser(stale)) throw new GuardError(`${s.username} already exists in the tenant and TrustBench did not create it. Rename or delete it in the Entra portal yourself.`);
    if (stale) {
      await graph('DELETE', `/users/${stale.id}`);
      await graph('DELETE', `/directory/deletedItems/${stale.id}`, undefined, { waitForReplication: true }).catch(() => undefined);
    }
    s.password = jmlPassword();
    const u = await graph('POST', '/users', testUserBody({ key: 'jml', displayName: `${s.displayName} (TrustBench JML)`, department: rule.department, jobTitle: 'New joiner' }, domain, s.password));
    s.directoryId = u.id;
    log(`Entra: user ${s.username} created (${rule.department})`);
    await entraSetGroup(u.id, m, rule, log);
    await entraSetRoles(u.id, m, rule.roles, log);
    s.department = rule.department;
    await kerberosUpsert(s.kerberos, s.password, rule.roles, log);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async mover(s, m, dept, log) {
    requireEntra();
    const rule = requireRule(m, dept);
    if (rule.department === s.department) throw Object.assign(new Error(`${s.displayName} is already in ${rule.department}. Pick another department.`), { status: 400 });
    await graph('PATCH', `/users/${s.directoryId}`, { department: rule.department, jobTitle: 'Moved' });
    log(`Entra: department ${s.department} → ${rule.department}`);
    await entraSetGroup(s.directoryId!, m, rule, log);
    await entraSetRoles(s.directoryId!, m, rule.roles, log);
    s.department = rule.department;
    setKerberosRoles(s.kerberos, rule.roles);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async leaver(s, m, _dept, log) {
    requireEntra();
    await graph('PATCH', `/users/${s.directoryId}`, { accountEnabled: false });
    log('Entra: sign-in blocked (accountEnabled = false)');
    await graph('POST', `/users/${s.directoryId}/revokeSignInSessions`);
    log('Entra: refresh tokens and session cookies revoked (revokeSignInSessions). Access tokens already issued stay valid until they expire.');
    await entraSetGroup(s.directoryId!, m, null, log);
    await entraSetRoles(s.directoryId!, m, [], log);
    await kerberosLock(s.kerberos, true, log);
    setKerberosRoles(s.kerberos, null);
    scimSync(s, m, { active: false, department: s.department, roles: [] }, log);
    endLabSessions(s, log);
  },
  async rehire(s, m, dept, log) {
    requireEntra();
    const rule = requireRule(m, dept ?? s.department);
    await graph('PATCH', `/users/${s.directoryId}`, { accountEnabled: true, department: rule.department, jobTitle: 'Rehired' });
    log('Entra: sign-in allowed again');
    await entraSetGroup(s.directoryId!, m, rule, log);
    await entraSetRoles(s.directoryId!, m, rule.roles, log);
    s.department = rule.department;
    await kerberosLock(s.kerberos, false, log);
    setKerberosRoles(s.kerberos, rule.roles);
    scimSync(s, m, { active: true, department: rule.department, roles: rule.roles, group: rule.group }, log);
  },
  async cleanup(s, _m, _dept, log) {
    if (s.directoryId) {
      const u = await graph('GET', `/users/${s.directoryId}?$select=id,userPrincipalName,companyName`, undefined, { quiet: true }).catch(() => null);
      if (u && isLabTestUser(u)) {
        await graph('DELETE', `/users/${u.id}`);
        await graph('DELETE', `/directory/deletedItems/${u.id}`, undefined, { waitForReplication: true }).catch(() => undefined);
        log('Entra: user deleted permanently');
      }
    }
  },
};

// ---------------------------------------------------------------- run a step

export async function runStep(target: Target, step: StepId, opts: { department?: string } = {}) {
  const s = getState(target);
  const def = STEPS.find((x) => x.id === step);
  if (!def) throw Object.assign(new Error(`Unknown step ${step}`), { status: 404 });
  if (!def.needs.includes(s.stage)) throw Object.assign(new Error(`${def.label} needs the person to be ${def.needs.join(' or ')}; now: ${s.stage}.`), { status: 409 });
  const m = getRoleModel();
  const lines: string[] = [];
  const log: Log = (x) => lines.push(x);
  const impl = (target === 'keycloak' ? keycloakSteps : entraSteps)[step];
  try {
    await impl(s, m, opts.department, log);
  } catch (e: any) {
    save(s);
    trace({ protocol: 'lifecycle', step: `jml.${step}`, connection: target, level: 'error', summary: `${def.label} failed: ${e.message}`, payload: { done: lines } });
    throw e;
  }
  if (step === 'cleanup') {
    const sc = scimUser(s);
    if (sc) deleteResource('User', sc.id);
    await kdc('/principals', { method: 'DELETE', body: { name: s.kerberos } }).catch(() => undefined);
    setKerberosRoles(s.kerberos, null);
    lines.push('SCIM record and Kerberos principal deleted');
    const fresh = blank(target);
    fresh.history = [...s.history, { at: new Date().toISOString(), step, summary: lines.join(' · ') }];
    save(fresh);
  } else {
    s.stage = step === 'joiner' ? 'joined' : step === 'mover' ? 'moved' : step === 'leaver' ? 'left' : 'rehired';
    s.history = [...s.history, { at: new Date().toISOString(), step, summary: lines.join(' · ') }].slice(-30);
    save(s);
  }
  trace({ protocol: 'lifecycle', step: `jml.${step}`, connection: target, level: step === 'leaver' ? 'warn' : 'success', summary: `${def.label}: ${s.displayName}${s.department ? ` (${s.department})` : ''} on ${target === 'keycloak' ? 'Keycloak' : 'Entra ID'}`, payload: { steps: lines } });
  return { log: lines, ...(await inspect(target)) };
}

export function resetJml() {
  setSetting('jml.keycloak', null);
  setSetting('jml.entra', null);
}

// ---------------------------------------------------------------- inspect

export type Check = { id: string; label: string; status: 'pass' | 'fail' | 'warn' | 'info'; detail: string };

export async function inspect(target: Target) {
  const s = getState(target);
  const m = getRoleModel();
  const rule = s.department ? ruleFor(m, s.department) : undefined;
  const active = s.stage === 'joined' || s.stage === 'moved' || s.stage === 'rehired';
  const want = active ? (rule?.roles ?? []) : [];
  const checks: Check[] = [];
  const facts: Record<string, unknown> = {};
  const add = (id: string, label: string, status: Check['status'], detail: string) => checks.push({ id, label, status, detail });
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

  if (s.stage === 'none') return { state: { ...s, password: undefined }, checks, facts, steps: STEPS };

  // Directory and the roles of the next token
  let roles: string[] = [];
  let groups: string[] = [];
  let enabled = false;
  try {
    if (target === 'keycloak') {
      const u = await findUser(s.username);
      enabled = !!u?.enabled;
      if (u) {
        roles = (await effectiveRealmRoles(u.id)).filter((r) => modelRoles(m).includes(r));
        groups = (await userGroups(u.id)).map((g) => g.name);
        const sessions = await userSessions(u.id);
        facts.idpSessions = sessions.length;
        add('idp-sessions', 'Keycloak SSO sessions', s.stage === 'left' && sessions.length ? 'fail' : 'info', `${sessions.length} active session(s)${s.stage === 'left' ? ' (the leaver step ends them)' : ''}`);
      }
      facts.directory = { exists: !!u, enabled, groups };
    } else {
      const u = await graph('GET', `/users/${s.directoryId}?$select=id,userPrincipalName,accountEnabled,department,signInSessionsValidFromDateTime`, undefined, { quiet: true }).catch(() => null);
      enabled = !!u?.accountEnabled;
      if (u) {
        const r = await entraRolesOf(u.id);
        roles = [...new Set(r.roles.map((x) => x.role))].filter((x) => modelRoles(m).includes(x));
        groups = r.groups.map((g) => g.id);
        facts.roleSources = r.roles;
        facts.groupNames = r.groups.map((g) => g.displayName);
        if (u.signInSessionsValidFromDateTime) add('revoked', 'Sessions valid from', 'info', `${u.signInSessionsValidFromDateTime}: refresh tokens issued before this time are refused.`);
      }
      facts.directory = { exists: !!u, enabled, department: u?.department, groups: facts.groupNames };
    }
  } catch (e: any) {
    add('directory', 'Directory', 'fail', e instanceof KeycloakError ? e.message : e.message);
  }
  add('signin', 'Sign-in', active === enabled ? 'pass' : 'fail', enabled ? 'Allowed: the account is enabled.' : `Refused: the account is disabled (${target === 'keycloak' ? 'Keycloak: "Account is disabled"' : 'Entra: AADSTS50057'}).`);
  add('roles', 'Roles in the next token', sameSet(roles, want) ? 'pass' : 'fail', `${roles.join(', ') || '(none)'}${sameSet(roles, want) ? '' : `; expected ${want.join(', ') || '(none)'}`}`);
  facts.nextToken = { roles, groups };

  // RBAC decisions for the next sign-in
  const policy = getPolicy();
  facts.decisions = policy.resources.map((r) => evaluate({ protocol: 'oidc', roles, groups, subject: s.directoryId ?? s.username, name: s.displayName }, r.id, policy));

  // SCIM
  const sc = scimUser(s);
  const scRoles = ((sc?.data.roles ?? []) as Array<{ value: string }>).map((x) => x.value);
  const scOk = !!sc && sc.data.active === active && sameSet(scRoles, want);
  add('scim', 'SCIM record', scOk ? 'pass' : 'fail', sc ? `active=${sc.data.active}, roles ${scRoles.join(', ') || '(none)'}, department ${sc.data[ENTERPRISE]?.department ?? '-'}` : 'missing');

  // Kerberos
  try {
    const r = await kdc('/principals');
    if (r.status !== 200) throw new Error(`KDC: ${r.json.error ?? r.status}`);
    // The agent answers { principals: [...] }.
    const list = (r.json.principals ?? []) as Array<{ name: string; attributes: string }>;
    const p = list.find((x) => x.name.startsWith(`${s.kerberos}@`));
    const locked = !!p && /DISALLOW_ALL_TIX/.test(p.attributes);
    const mapped = getPolicy().kerberosRoleMap[`${s.kerberos}@${cfg().krb.realm}`] ?? [];
    add('kerberos', 'Kerberos principal', !!p && locked === !active && sameSet(mapped, want) ? 'pass' : 'fail', p ? `${p.name}: ${locked ? 'locked (no tickets)' : 'can get tickets'}; mapped roles ${mapped.join(', ') || '(none)'}` : 'missing');
  } catch {
    add('kerberos', 'Kerberos principal', 'warn', 'The KDC agent is not reachable.');
  }

  // TrustBench sessions that still carry old roles
  const sessions = labSessionsFor(s);
  facts.labSessions = sessions;
  const stale = sessions.filter((x) => !sameSet(x.roles.filter((r) => modelRoles(m).includes(r)), want));
  add(
    'lab-sessions',
    'Existing TrustBench sessions',
    stale.length ? 'warn' : 'pass',
    sessions.length
      ? stale.length
        ? `${stale.length} session(s) still hold ${[...new Set(stale.flatMap((x) => x.roles))].join(', ') || 'no roles'}: roles are copied into the session at sign-in and only change with a new token (sign in again or refresh).`
        : `${sessions.length} session(s), roles up to date.`
      : 'None. Sign in as the person on the Test buttons to see one.',
  );
  return { state: { ...s, password: active || s.stage === 'left' ? s.password : undefined }, checks, facts, steps: STEPS };
}

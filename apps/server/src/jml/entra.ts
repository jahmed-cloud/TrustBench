// Entra side of the role model and the joiner / mover / leaver scenario. Same guard rules as the setup:
// groups must have a tb- mailNickname AND a "TrustBench lab" description; users are tb- test users.
import { randomUUID } from 'node:crypto';
import { setSetting } from '../settings.ts';
import { GuardError, graph, graphList, pause } from '../entra-admin/graph.ts';
import { ensureAssignment, labObjects } from '../entra-admin/setup.ts';
import { entraGroupIds, type RoleDef, type RoleModel } from './rolemodel.ts';

export const GROUP_MARKER = 'TrustBench lab';

export type LabGroup = { id: string; displayName: string; mailNickname: string; description?: string };

export const isLabGroup = (g: { mailNickname?: string | null; description?: string | null } | null | undefined) => !!g && String(g.mailNickname ?? '').startsWith('tb-') && String(g.description ?? '').startsWith(GROUP_MARKER);

export async function assertLabGroup(id: string) {
  const g = await graph('GET', `/groups/${id}?$select=id,displayName,mailNickname,description`, undefined, { quiet: true, waitForReplication: true });
  if (!isLabGroup(g)) throw new GuardError(`Refusing to change group "${g?.displayName ?? id}": TrustBench did not create it.`);
  return g as LabGroup;
}

export const groupNickname = (group: string) => `tb-${group}`.replace(/[^A-Za-z0-9-]/g, '-').slice(0, 60);

export async function listLabGroups(): Promise<LabGroup[]> {
  const list = await graphList<LabGroup>(`/groups?$filter=startswith(mailNickname,'tb-')&$select=id,displayName,mailNickname,description&$count=true`, { headers: { ConsistencyLevel: 'eventual' }, quiet: true });
  return list.filter(isLabGroup);
}

export async function ensureLabGroup(rule: { department: string; group: string }): Promise<LabGroup> {
  const nick = groupNickname(rule.group);
  const found = await graph('GET', `/groups?$filter=mailNickname eq '${nick}'&$select=id,displayName,mailNickname,description`, undefined, { quiet: true });
  const mine = (found?.value ?? []).find(isLabGroup);
  if (mine) return mine;
  if (found?.value?.length) throw new GuardError(`A group with mailNickname ${nick} already exists and was not created by TrustBench.`);
  return graph('POST', '/groups', { displayName: `TrustBench ${rule.group}`, mailNickname: nick, description: `${GROUP_MARKER}: birthright group for ${rule.department}`, securityEnabled: true, mailEnabled: false });
}

/** Adds the model's roles that the app does not have yet (existing roles are never removed or re-keyed). */
export async function ensureAppRoles(objectId: string, roles: RoleDef[]) {
  const app = await graph('GET', `/applications/${objectId}?$select=id,appRoles,tags`, undefined, { quiet: true });
  if (!app?.tags?.includes('trustbench')) throw new GuardError('Refusing to change an app that is not tagged trustbench.');
  const have = new Set<string>((app.appRoles ?? []).map((r: any) => r.value));
  const missing = roles.filter((r) => !have.has(r.value));
  if (!missing.length) return [];
  const appRoles = [...(app.appRoles ?? []), ...missing.map((r) => ({ id: randomUUID(), value: r.value, displayName: r.displayName, description: r.description || r.displayName, allowedMemberTypes: ['User'], isEnabled: true }))];
  await graph('PATCH', `/applications/${objectId}`, { appRoles });
  return missing.map((r) => r.value);
}

/** ensureAssignment, retried while a just-added app role reaches the service principal. */
export async function assignWithRetry(spId: string, principalId: string, role: string | null) {
  for (let i = 0; ; i++) {
    try {
      return await ensureAssignment(spId, principalId, role);
    } catch (e: any) {
      if (!/not found on the enterprise app/.test(e.message) || i >= 10) throw e;
      await pause(3000);
    }
  }
}

export type ApplyResult = { target: string; status: 'done' | 'warning' | 'skipped' | 'failed'; detail: string };

export async function applyEntraModel(m: RoleModel): Promise<ApplyResult[]> {
  const o = labObjects();
  if (!o?.web || !o.saml) return [{ target: 'Entra ID', status: 'skipped', detail: 'The TrustBench apps are not set up in Entra yet.' }];
  const out: ApplyResult[] = [];
  const addedWeb = await ensureAppRoles(o.web.objectId, m.roles);
  const addedSaml = await ensureAppRoles(o.saml.objectId, m.roles);
  out.push({ target: 'Entra app roles', status: 'done', detail: addedWeb.length || addedSaml.length ? `Added ${[...new Set([...addedWeb, ...addedSaml])].join(', ')} to the web and SAML apps` : 'All roles already exist on the web and SAML apps' });
  const ids = { ...entraGroupIds() };
  let p1Warned = false;
  for (const rule of m.rules) {
    const g = await ensureLabGroup(rule);
    ids[rule.group] = g.id;
    const done: string[] = [];
    for (const role of rule.roles) {
      for (const [label, sp] of [['web', o.web.servicePrincipalId!], ['SAML', o.saml.servicePrincipalId]] as const) {
        try {
          await assignWithRetry(sp, g.id, role);
          done.push(`${label} ${role}`);
        } catch (e: any) {
          if (!p1Warned) out.push({ target: `Group ${g.displayName}`, status: 'warning', detail: `Assigning a group to an app role failed (${e.message}). Group-based assignment needs Entra ID P1 or P2; the joiner / mover / leaver scenario assigns users directly instead.` });
          p1Warned = true;
        }
      }
    }
    out.push({ target: `Group ${g.displayName}`, status: 'done', detail: `${g.id}${done.length ? ` → ${done.join(', ')}` : ''}` });
  }
  setSetting('rolemodel.entraGroups', ids);
  return out;
}

/** App roles the user holds on the web app, directly or through a group, with where each comes from. */
export async function entraRolesOf(userId: string) {
  const o = labObjects();
  if (!o?.web?.servicePrincipalId) return { roles: [] as Array<{ role: string; source: string }>, groups: [] as Array<{ id: string; displayName: string }> };
  const sp = await graph('GET', `/servicePrincipals/${o.web.servicePrincipalId}?$select=id,appRoles`, undefined, { quiet: true });
  const name = (id: string) => sp.appRoles?.find((r: any) => r.id === id)?.value ?? (id === '00000000-0000-0000-0000-000000000000' ? 'Default access' : id);
  const direct = await graphList<any>(`/users/${userId}/appRoleAssignments?$top=999`, { quiet: true });
  const groups = (await graphList<any>(`/users/${userId}/memberOf/microsoft.graph.group?$select=id,displayName`, { quiet: true })).map((g) => ({ id: g.id as string, displayName: g.displayName as string }));
  const roles: Array<{ role: string; source: string }> = direct.filter((a) => a.resourceId === sp.id).map((a) => ({ role: name(a.appRoleId), source: 'direct assignment' }));
  for (const g of groups) {
    const ga = await graphList<any>(`/groups/${g.id}/appRoleAssignments?$top=999`, { quiet: true }).catch(() => []);
    for (const a of ga.filter((x) => x.resourceId === sp.id)) roles.push({ role: name(a.appRoleId), source: `group ${g.displayName}` });
  }
  return { roles, groups };
}

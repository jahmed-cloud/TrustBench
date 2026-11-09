// One-button Entra setup, teardown and rebuild, run as background jobs with step-by-step progress.
// It replaced the old infra/entra-tools/entra.sh script (Azure CLI + bash) with Graph calls from the server.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { cfg } from '../config.ts';
import { bootstrapFile, deleteConnection, importBootstrap, readBootstrap, seedDefaults } from '../connections.ts';
import { clientCert, invalidateOidc } from '../oidc/client.ts';
import { spCerts } from '../saml/sp.ts';
import { importSamlMetadata } from '../saml/routes.ts';
import { scimToken, tunnelInfo } from '../scim/routes.ts';
import { getSetting, setSetting } from '../settings.ts';
import { trace } from '../trace.ts';
import { adminStatus, hasScope } from './auth.ts';
import {
  NAMES,
  SAML_ENTITY_ID,
  SAML_TEMPLATE_ID,
  TEST_USERS,
  apiAppBody,
  certificateCredential,
  consentPlan,
  generatePassword,
  pemToBase64Der,
  pickGraphPermissionIds,
  samlAppPatch,
  samlServicePrincipalPatch,
  servicePrincipalBody,
  testUserBody,
  testUserUpn,
  webAppBody,
  type LabAppKey,
} from './blueprint.ts';
import { assertLabGroup, listLabGroups } from '../jml/entra.ts';
import { GRAPH_APP_ID, GraphError, LAB_TAG, assertLabApp, assertLabUser, eventual, explainGraphError, graph, graphList, isLabTagged, isLabTestUser, pause, transportFetch } from './graph.ts';

// ---------------------------------------------------------------- jobs

export type StepStatus = 'pending' | 'running' | 'done' | 'warning' | 'skipped' | 'failed';
export type JobStep = { id: string; label: string; status: StepStatus; detail?: string };
export type Job = { id: string; kind: string; state: 'running' | 'done' | 'failed'; steps: JobStep[]; startedAt: string; finishedAt?: string; error?: string; result?: unknown };

let job: Job | null = null;

export const currentJob = () => job;
export const isJobRunning = () => job?.state === 'running';

export class JobContext {
  job: Job;
  constructor(job: Job) {
    this.job = job;
  }
  private find(id: string, label?: string) {
    let s = this.job.steps.find((x) => x.id === id);
    if (!s) {
      s = { id, label: label ?? id, status: 'pending' };
      this.job.steps.push(s);
    }
    return s;
  }
  async step<T>(id: string, fn: (note: (detail: string) => void) => Promise<T>): Promise<T> {
    const s = this.find(id);
    s.status = 'running';
    s.detail = undefined;
    try {
      const out = await fn((d) => (s.detail = d));
      if (s.status === 'running') s.status = 'done';
      return out;
    } catch (e) {
      s.status = 'failed';
      s.detail = explainGraphError(e);
      throw e;
    }
  }
  warn(id: string, detail: string) {
    const s = this.find(id);
    s.status = 'warning';
    s.detail = detail;
  }
  skip(id: string, reason: string) {
    const s = this.find(id);
    s.status = 'skipped';
    s.detail = reason;
  }
}

/** Starts a job unless one is running. Returns the job and a promise that settles when it finishes. */
export function startJob(kind: string, steps: Array<[string, string]>, run: (ctx: JobContext) => Promise<unknown>) {
  if (isJobRunning()) throw Object.assign(new Error(`A "${job!.kind}" job is still running.`), { status: 409 });
  const j: Job = { id: randomUUID(), kind, state: 'running', steps: steps.map(([id, label]) => ({ id, label, status: 'pending' })), startedAt: new Date().toISOString() };
  job = j;
  const ctx = new JobContext(j);
  const done = run(ctx).then(
    (result) => {
      j.state = 'done';
      j.result = result;
      j.finishedAt = new Date().toISOString();
      for (const s of j.steps) if (s.status === 'pending') s.status = 'skipped';
    },
    (e) => {
      j.state = 'failed';
      j.error = explainGraphError(e);
      j.finishedAt = new Date().toISOString();
      trace({ protocol: 'entra-admin', step: `entra.${kind}.failed`, level: 'error', summary: `${kind} failed: ${j.error}` });
    },
  );
  return { job: j, done };
}

// ---------------------------------------------------------------- lab objects (persisted in the bootstrap file)

export type LabObjects = {
  tenantId: string;
  createdAt: string;
  createdBy: string;
  web?: { appId: string; objectId: string; servicePrincipalId?: string; secret?: string; secretKeyId?: string; certKeyId?: string };
  api?: { appId: string; objectId: string; servicePrincipalId?: string; secret?: string };
  saml?: { appId: string; objectId: string; servicePrincipalId: string; entityId: string; encryptionKeyId?: string };
  scim?: { appId: string; objectId: string; servicePrincipalId: string; jobId?: string };
};

export function labObjects(): LabObjects | null {
  return readBootstrap() as LabObjects | null;
}

export function writeLabObjects(o: LabObjects) {
  const f = bootstrapFile();
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(`${f}.tmp`, JSON.stringify(o, null, 2));
  renameSync(`${f}.tmp`, f);
  try {
    chmodSync(f, 0o600);
  } catch {
    /* not supported on this filesystem */
  }
}

export function removeLabObjects() {
  const f = bootstrapFile();
  if (existsSync(f)) rmSync(f);
}

export type TestUser = { key: string; id: string; upn: string; displayName: string; role: string; password: string };
export const testUsers = () => getSetting<TestUser[]>('entra.testUsers', []);

// ---------------------------------------------------------------- Graph helpers

export async function listLabApps() {
  return graphList<{ id: string; appId: string; displayName: string; createdDateTime: string; tags: string[] }>(
    `/applications?$filter=tags/any(t:t eq '${LAB_TAG}')&$select=id,appId,displayName,createdDateTime,tags&$count=true`,
    eventual,
  );
}

export async function listTestUsers() {
  const users = await graphList<{ id: string; userPrincipalName: string; companyName: string; displayName: string; accountEnabled: boolean; department?: string }>(
    `/users?$filter=startswith(userPrincipalName,'tb-')&$select=id,userPrincipalName,companyName,displayName,accountEnabled,department,jobTitle&$count=true`,
    eventual,
  );
  return users.filter(isLabTestUser);
}

export async function findServicePrincipal(appId: string) {
  const r = await graph('GET', `/servicePrincipals?$filter=appId eq '${appId}'&$select=id,appId,displayName,tags,appRoles,oauth2PermissionScopes,appRoleAssignmentRequired,accountEnabled`, undefined, { quiet: true });
  return (r?.value?.[0] ?? null) as any;
}

async function ensureServicePrincipal(appId: string) {
  return (await findServicePrincipal(appId)) ?? (await graph('POST', '/servicePrincipals', servicePrincipalBody(appId), { waitForReplication: true }));
}

/** Assigns a principal to an app role on a service principal (no-op if already assigned). */
export async function ensureAssignment(spId: string, principalId: string, roleValue: string | null) {
  const sp = await graph('GET', `/servicePrincipals/${spId}?$select=id,appRoles`, undefined, { quiet: true, waitForReplication: true });
  const role = roleValue ? sp.appRoles?.find((r: any) => r.value === roleValue) : null;
  if (roleValue && !role) throw new Error(`App role ${roleValue} not found on the enterprise app`);
  const appRoleId = role?.id ?? '00000000-0000-0000-0000-000000000000';
  const existing = await graphList<any>(`/servicePrincipals/${spId}/appRoleAssignedTo?$top=999`, { quiet: true });
  if (existing.some((a) => a.principalId === principalId && a.appRoleId === appRoleId)) return 'already assigned';
  await graph('POST', `/servicePrincipals/${spId}/appRoleAssignedTo`, { principalId, resourceId: spId, appRoleId }, { waitForReplication: true });
  return 'assigned';
}

async function addSecret(objectId: string, displayName: string) {
  const end = new Date(Date.now() + 365 * 86400_000).toISOString();
  const r = await graph('POST', `/applications/${objectId}/addPassword`, { passwordCredential: { displayName, endDateTime: end } }, { waitForReplication: true });
  return { secret: String(r.secretText), keyId: String(r.keyId) };
}

/**
 * After Repair: removes the older secrets TrustBench made on a lab app (display name "trustbench ..."), keeping the
 * one just saved. Without this every Repair leaves another valid, year-long secret behind. Secrets someone added by
 * hand (any other name) are left alone. Runs only after the connections use the new secret.
 */
async function removeOlderLabSecrets(objectId: string, keepKeyId: string) {
  await assertLabApp(objectId);
  const app = await graph('GET', `/applications/${objectId}?$select=passwordCredentials`, undefined, { quiet: true });
  let removed = 0;
  for (const p of app?.passwordCredentials ?? []) {
    if (p.keyId === keepKeyId || !/^trustbench\b/i.test(String(p.displayName ?? ''))) continue;
    await graph('POST', `/applications/${objectId}/removePassword`, { keyId: p.keyId });
    removed++;
  }
  return removed;
}

async function defaultDomain() {
  const org = await graph('GET', '/organization?$select=id,displayName,verifiedDomains', undefined, { quiet: true });
  const domains = org?.value?.[0]?.verifiedDomains ?? [];
  return String((domains.find((d: any) => d.isDefault) ?? domains[0])?.name ?? '');
}

/** What "Grant admin consent" does, done through Graph: delegated grants + app role assignments. */
async function grantConsent(clientAppObjectId: string, clientSpId: string) {
  const app = await graph('GET', `/applications/${clientAppObjectId}?$select=requiredResourceAccess`, undefined, { quiet: true });
  const done: string[] = [];
  for (const p of consentPlan(app)) {
    const res = await findServicePrincipal(p.resourceAppId);
    if (!res) throw new Error(`Resource ${p.resourceAppId} has no service principal in this tenant`);
    if (p.scopeIds.length) {
      const scope = p.scopeIds.map((id) => res.oauth2PermissionScopes?.find((s: any) => s.id === id)?.value).filter(Boolean).join(' ');
      const existing = await graph('GET', `/oauth2PermissionGrants?$filter=clientId eq '${clientSpId}' and resourceId eq '${res.id}'`, undefined, { quiet: true });
      const grant = existing?.value?.find((g: any) => g.consentType === 'AllPrincipals');
      if (grant) await graph('PATCH', `/oauth2PermissionGrants/${grant.id}`, { scope });
      else await graph('POST', '/oauth2PermissionGrants', { clientId: clientSpId, consentType: 'AllPrincipals', resourceId: res.id, scope }, { waitForReplication: true });
      done.push(`${res.displayName}: ${scope}`);
    }
    for (const roleId of p.roleIds) {
      const assigned = await graphList<any>(`/servicePrincipals/${clientSpId}/appRoleAssignments`, { quiet: true });
      if (!assigned.some((a) => a.appRoleId === roleId && a.resourceId === res.id)) {
        await graph('POST', `/servicePrincipals/${res.id}/appRoleAssignedTo`, { principalId: clientSpId, resourceId: res.id, appRoleId: roleId }, { waitForReplication: true });
      }
      done.push(`${res.displayName}: ${res.appRoles?.find((r: any) => r.id === roleId)?.value ?? roleId} (application)`);
    }
  }
  return done;
}

async function instantiateTemplate(displayName: string) {
  const inst = await graph('POST', `/applicationTemplates/${SAML_TEMPLATE_ID}/instantiate`, { displayName });
  const ids = { objectId: String(inst.application.id ?? inst.application.objectId), appId: String(inst.application.appId), spId: String(inst.servicePrincipal.id ?? inst.servicePrincipal.objectId) };
  // The template creates untagged objects. Tag them before anything else can fail, so a half-finished setup
  // never leaves an app that the guard would refuse to clean up.
  await graph('PATCH', `/applications/${ids.objectId}`, { tags: [LAB_TAG] }, { waitForReplication: true });
  await graph('PATCH', `/servicePrincipals/${ids.spId}`, { tags: [LAB_TAG, 'WindowsAzureActiveDirectoryIntegratedApp'] }, { waitForReplication: true });
  return ids;
}

// ---------------------------------------------------------------- setup

export type SetupOptions = { testUsers?: boolean; scim?: boolean; adopt?: boolean; metadataFetch?: typeof fetch };

export const SETUP_STEPS: Array<[string, string]> = [
  ['preflight', 'Check the tenant and existing TrustBench apps'],
  ['graph', 'Look up Microsoft Graph permission IDs'],
  ['api', 'API app: scopes Lab.Read / Lab.Write, app roles, identifier URI, secret'],
  ['web', 'Web app (OIDC): redirect and logout URLs, app roles, claims, client certificate, secret'],
  ['saml', 'SAML enterprise app: identifier, reply URL, roles, signing and encryption certificates'],
  ['consent', 'Grant admin consent'],
  ['users', 'Create test users tb-admin, tb-editor, tb-viewer'],
  ['assign', 'Assign app roles'],
  ['scim', 'Configure SCIM provisioning to TrustBench'],
  ['import', 'Save the IDs and import them into TrustBench connections'],
  ['metadata', 'Import the SAML federation metadata'],
];

export async function runSetup(ctx: JobContext, opts: SetupOptions = {}) {
  const base = cfg().publicBaseUrl;
  const admin = adminStatus();
  if (!admin.signedIn) throw new Error('No Entra admin is signed in.');

  const pre = await ctx.step('preflight', async (note) => {
    const me = await graph('GET', '/me?$select=id,displayName,userPrincipalName');
    const domain = await defaultDomain();
    const existing = await listLabApps();
    if (existing.length && !opts.adopt) {
      throw new Error(`TrustBench apps already exist in this tenant (${existing.map((a) => a.displayName).join(', ')}). Use "Repair" to adopt them, or "Reset everything" first.`);
    }
    note(`Signed in as ${me.userPrincipalName}; default domain ${domain}; ${existing.length ? `adopting ${existing.length} existing app(s)` : 'no TrustBench apps yet'}`);
    return { me, domain, existing };
  });
  const existing = (name: string) => pre.existing.find((a) => a.displayName === name);

  const graphIds = await ctx.step('graph', async () => pickGraphPermissionIds(await graph('GET', `/servicePrincipals(appId='${GRAPH_APP_ID}')?$select=id,oauth2PermissionScopes`)));

  // ---- API
  const api = await ctx.step('api', async (note) => {
    let app = existing(NAMES.api) as any;
    if (app) {
      await assertLabApp(app.id);
      const full = await graph('GET', `/applications/${app.id}?$select=id,appId,api,appRoles`);
      await graph('PATCH', `/applications/${app.id}`, apiAppBody(graphIds, full));
    } else app = await graph('POST', '/applications', apiAppBody(graphIds));
    await graph('PATCH', `/applications/${app.id}`, { identifierUris: [`api://${app.appId}`] }, { waitForReplication: true });
    const sp = await ensureServicePrincipal(app.appId);
    const { secret, keyId: secretKeyId } = await addSecret(app.id, 'trustbench on-behalf-of');
    const full = await graph('GET', `/applications/${app.id}?$select=id,appId,api,appRoles`, undefined, { waitForReplication: true });
    const scope = (v: string) => full.api.oauth2PermissionScopes.find((s: any) => s.value === v)?.id as string;
    const role = (v: string) => full.appRoles.find((r: any) => r.value === v)?.id as string;
    note(`appId ${app.appId}, api://${app.appId}/Lab.Read and Lab.Write, app roles Lab.Read.All and Lab.Write.All`);
    return { appId: String(app.appId), objectId: String(app.id), servicePrincipalId: String(sp.id), secret, secretKeyId, scopeIds: { read: scope('Lab.Read'), write: scope('Lab.Write') }, roleIds: { readAll: role('Lab.Read.All') } };
  });

  // ---- web (OIDC)
  const web = await ctx.step('web', async (note) => {
    const cert = clientCert('entra');
    const certKeyId = randomUUID();
    const certificate = { keyId: certKeyId, base64Der: pemToBase64Der(cert.certPem), displayName: `CN=trustbench-entra-client (${cert.info.thumbprint.slice(0, 8)})` };
    let app = existing(NAMES.web) as any;
    if (app) {
      await assertLabApp(app.id);
      const full = await graph('GET', `/applications/${app.id}?$select=id,appId,appRoles`);
      await graph('PATCH', `/applications/${app.id}`, webAppBody(base, graphIds, api, { existingRoles: full.appRoles, certificate }));
    } else app = await graph('POST', '/applications', webAppBody(base, graphIds, api, { certificate }));
    const sp = await ensureServicePrincipal(app.appId);
    const s = await addSecret(app.id, 'trustbench web');
    note(`appId ${app.appId}; client certificate ${cert.info.thumbprint} uploaded for private_key_jwt`);
    return { appId: String(app.appId), objectId: String(app.id), servicePrincipalId: String(sp.id), secret: s.secret, secretKeyId: s.keyId, certKeyId };
  });

  // ---- SAML
  const saml = await ctx.step('saml', async (note) => {
    const found = existing(NAMES.saml) as any;
    let ids: { objectId: string; appId: string; spId: string };
    if (found) {
      await assertLabApp(found.id);
      const sp = await findServicePrincipal(found.appId);
      ids = { objectId: found.id, appId: found.appId, spId: sp.id };
    } else ids = await instantiateTemplate(NAMES.saml);
    const full = await graph('GET', `/applications/${ids.objectId}?$select=id,appRoles`, undefined, { waitForReplication: true });
    await graph('PATCH', `/applications/${ids.objectId}`, samlAppPatch(base, full.appRoles), { waitForReplication: true });
    await graph('PATCH', `/servicePrincipals/${ids.spId}`, samlServicePrincipalPatch(base), { waitForReplication: true });
    const sp = await graph('GET', `/servicePrincipals/${ids.spId}?$select=id,preferredTokenSigningKeyThumbprint`);
    let thumb = sp.preferredTokenSigningKeyThumbprint as string | null;
    if (!thumb) {
      const end = new Date(Date.now() + 2 * 365 * 86400_000).toISOString();
      const c = await graph('POST', `/servicePrincipals/${ids.spId}/addTokenSigningCertificate`, { displayName: 'CN=TrustBench SAML signing', endDateTime: end }, { waitForReplication: true });
      thumb = String(c.thumbprint);
      await graph('PATCH', `/servicePrincipals/${ids.spId}`, { preferredTokenSigningKeyThumbprint: thumb });
    }
    // Upload the SP encryption certificate now; token encryption itself stays off until you switch it on.
    const enc = spCerts('entra-saml').encryption;
    const encryptionKeyId = randomUUID();
    await graph('PATCH', `/applications/${ids.objectId}`, { keyCredentials: [certificateCredential({ keyId: encryptionKeyId, base64Der: pemToBase64Der(enc.certPem), displayName: 'CN=trustbench-entra-saml-sp-encryption' }, 'Encrypt')] });
    note(`appId ${ids.appId}; identifier ${SAML_ENTITY_ID}; signing certificate ${thumb}`);
    return { appId: ids.appId, objectId: ids.objectId, servicePrincipalId: ids.spId, entityId: SAML_ENTITY_ID, encryptionKeyId };
  });

  // ---- consent
  await ctx.step('consent', async (note) => {
    try {
      const a = await grantConsent(api.objectId, api.servicePrincipalId);
      const w = await grantConsent(web.objectId, web.servicePrincipalId);
      note(`Granted: ${[...a, ...w].join('; ')}`);
    } catch (e) {
      ctx.warn('consent', `${explainGraphError(e)} Grant it by hand: App registrations → TrustBench - web / TrustBench - API → API permissions → Grant admin consent.`);
    }
  });

  // ---- test users
  let users: TestUser[] = [];
  if (opts.testUsers) {
    users = await ctx.step('users', async (note) => {
      const out: TestUser[] = [];
      for (const u of TEST_USERS) {
        const upn = testUserUpn(u.key, pre.domain);
        const password = generatePassword();
        let found: any = null;
        try {
          found = await graph('GET', `/users/${encodeURIComponent(upn)}?$select=id,userPrincipalName,companyName`, undefined, { quiet: true });
        } catch (e) {
          if (!(e instanceof GraphError && e.status === 404)) throw e;
        }
        let id: string;
        if (found) {
          await assertLabUser(found.id);
          await graph('PATCH', `/users/${found.id}`, { accountEnabled: true, department: u.department, jobTitle: u.jobTitle, passwordProfile: { password, forceChangePasswordNextSignIn: false } });
          id = found.id;
        } else id = (await graph('POST', '/users', testUserBody(u, pre.domain, password))).id;
        out.push({ key: u.key, id, upn, displayName: u.displayName, role: u.role, password });
      }
      setSetting('entra.testUsers', out);
      note(out.map((u) => `${u.upn} (${u.role})`).join(', '));
      return out;
    });
  } else ctx.skip('users', 'Not requested');

  // ---- assignments
  await ctx.step('assign', async (note) => {
    const done: string[] = [];
    for (const spId of [web.servicePrincipalId, saml.servicePrincipalId]) {
      done.push(`you → Lab.Admin (${await ensureAssignment(spId, pre.me.id, 'Lab.Admin')})`);
      for (const u of users) done.push(`${u.upn} → ${u.role} (${await ensureAssignment(spId, u.id, u.role)})`);
    }
    note([...new Set(done)].join('; '));
  });

  // ---- SCIM
  let scim: LabObjects['scim'];
  if (!opts.scim) ctx.skip('scim', 'Not requested');
  else {
    const tunnel = await tunnelInfo();
    if (!tunnel.running) ctx.skip('scim', 'The tunnel is not running. Start it with: docker compose --profile tunnel up -d, then run Repair.');
    else if (!hasScope('Synchronization.ReadWrite.All')) ctx.skip('scim', 'The admin token has no Synchronization.ReadWrite.All (Azure CLI tokens never do). Use the setup app with that permission, or configure provisioning by hand (SCIM labs).');
    else
      scim = await ctx.step('scim', async (note) => {
        const found = existing(NAMES.scim) as any;
        let ids: { objectId: string; appId: string; spId: string };
        if (found) {
          await assertLabApp(found.id);
          ids = { objectId: found.id, appId: found.appId, spId: (await findServicePrincipal(found.appId)).id };
        } else ids = await instantiateTemplate(NAMES.scim);
        await graph('PATCH', `/applications/${ids.objectId}`, { tags: [LAB_TAG] }, { waitForReplication: true });
        await graph('PATCH', `/servicePrincipals/${ids.spId}`, { tags: [LAB_TAG, 'WindowsAzureActiveDirectoryIntegratedApp'] }, { waitForReplication: true });
        const templates = await graph('GET', `/servicePrincipals/${ids.spId}/synchronization/templates`, undefined, { waitForReplication: true });
        const templateId = String((templates?.value ?? []).find((t: any) => t.factoryTag === 'scim' || String(t.id).startsWith('scim'))?.id ?? 'scim');
        await graph('PUT', `/servicePrincipals/${ids.spId}/synchronization/secrets`, { value: [{ key: 'BaseAddress', value: tunnel.scimUrl }, { key: 'SecretToken', value: scimToken() }] });
        const jobs = await graph('GET', `/servicePrincipals/${ids.spId}/synchronization/jobs`);
        const jobId = String(jobs?.value?.[0]?.id ?? (await graph('POST', `/servicePrincipals/${ids.spId}/synchronization/jobs`, { templateId })).id);
        for (const u of users.length ? users : [{ id: pre.me.id }]) await ensureAssignment(ids.spId, u.id, null).catch(() => undefined);
        await graph('POST', `/servicePrincipals/${ids.spId}/synchronization/jobs/${jobId}/start`);
        note(`Provisioning to ${tunnel.scimUrl} started (template ${templateId}). The first cycle can take up to 40 minutes; use provision on demand in the portal for an instant test.`);
        return { appId: ids.appId, objectId: ids.objectId, servicePrincipalId: ids.spId, jobId };
      });
  }

  // ---- save + import
  await ctx.step('import', async (note) => {
    writeLabObjects({
      tenantId: admin.tenantId,
      createdAt: new Date().toISOString(),
      createdBy: pre.me.userPrincipalName,
      web: { appId: web.appId, objectId: web.objectId, servicePrincipalId: web.servicePrincipalId, secret: web.secret, secretKeyId: web.secretKeyId, certKeyId: web.certKeyId },
      api: { appId: api.appId, objectId: api.objectId, servicePrincipalId: api.servicePrincipalId, secret: api.secret },
      saml,
      scim,
    });
    const r = importBootstrap();
    invalidateOidc();
    let msg = r.imported ? 'Connections "entra" and "entra-saml" now point at the new apps.' : String((r as any).reason);
    if (r.imported && opts.adopt) {
      const removed = (await removeOlderLabSecrets(web.objectId, web.secretKeyId)) + (await removeOlderLabSecrets(api.objectId, api.secretKeyId));
      if (removed) msg += ` Removed ${removed} older TrustBench secret(s) from the web and API apps.`;
    }
    note(msg);
  });

  await ctx.step('metadata', async (note) => {
    let lastError = '';
    for (let i = 0; i < 12; i++) {
      try {
        const out = await importSamlMetadata('entra-saml', {}, opts.metadataFetch ?? transportFetch());
        note(`Imported ${out.metadata.certificates.length} signing certificate(s) from the federation metadata.`);
        return;
      } catch (e: any) {
        lastError = e.message;
        await pause(5000);
      }
    }
    ctx.warn('metadata', `Entra did not serve the app's metadata yet (${lastError}). Click Import IdP metadata on Connections → entra-saml in a minute.`);
  });

  trace({ protocol: 'entra-admin', step: 'entra.setup.complete', level: 'success', summary: `Entra setup complete: ${NAMES.web}, ${NAMES.api}, ${NAMES.saml}${scim ? `, ${NAMES.scim}` : ''}${users.length ? ` and ${users.length} test users` : ''}`, payload: { web: web.appId, api: api.appId, saml: saml.appId, scim: scim?.appId, testUsers: users.map((u) => u.upn) } });
  return { web: web.appId, api: api.appId, saml: saml.appId, scim: scim?.appId, testUsers: users.map(({ password: _p, ...u }) => u) };
}

// ---------------------------------------------------------------- teardown

export type TeardownOptions = { permanent?: boolean; deleteUsers?: boolean };

export const TEARDOWN_STEPS: Array<[string, string]> = [
  ['inventory', 'Find everything TrustBench created'],
  ['apps', 'Delete the app registrations (enterprise apps go with them)'],
  ['users', 'Delete the test users'],
  ['groups', 'Delete the lab groups (role model)'],
  ['purge', 'Permanently delete them from the recycle bin'],
  ['local', 'Forget the deleted apps in TrustBench'],
];

export async function inventory() {
  const [apps, users, groups] = await Promise.all([listLabApps(), listTestUsers().catch(() => []), listLabGroups().catch(() => [])]);
  return { apps, users, groups };
}

export async function runTeardown(ctx: JobContext, opts: TeardownOptions = {}) {
  const deleteUsers = opts.deleteUsers ?? true;
  const inv = await ctx.step('inventory', async (note) => {
    const i = await inventory();
    note(`${i.apps.length} app(s): ${i.apps.map((a) => a.displayName).join(', ') || 'none'}; ${i.users.length} test user(s); ${i.groups.length} lab group(s)`);
    return i;
  });
  const deleted: Array<{ id: string; kind: string }> = [];
  await ctx.step('apps', async (note) => {
    for (const a of inv.apps) {
      await assertLabApp(a.id);
      await graph('DELETE', `/applications/${a.id}`);
      deleted.push({ id: a.id, kind: 'application' });
    }
    note(inv.apps.length ? `Deleted ${inv.apps.map((a) => a.displayName).join(', ')}` : 'Nothing to delete');
  });
  if (deleteUsers) {
    await ctx.step('users', async (note) => {
      for (const u of inv.users) {
        await assertLabUser(u.id);
        await graph('DELETE', `/users/${u.id}`);
        deleted.push({ id: u.id, kind: 'user' });
      }
      note(inv.users.length ? `Deleted ${inv.users.map((u) => u.userPrincipalName).join(', ')}` : 'No test users');
    });
  } else ctx.skip('users', 'Kept (not requested)');
  if (deleteUsers) {
    await ctx.step('groups', async (note) => {
      for (const g of inv.groups) {
        await assertLabGroup(g.id);
        await graph('DELETE', `/groups/${g.id}`);
        deleted.push({ id: g.id, kind: 'group' });
      }
      note(inv.groups.length ? `Deleted ${inv.groups.map((g) => g.displayName).join(', ')}` : 'No lab groups');
    });
  } else ctx.skip('groups', 'Kept (not requested)');
  if (opts.permanent) {
    await ctx.step('purge', async (note) => {
      // Security groups skip the recycle bin (only Microsoft 365 groups are soft-deleted), so only apps and users are purged.
      const now = deleted.filter((x) => x.kind !== 'group');
      // TrustBench apps an earlier, non-permanent reset left in the recycle bin still hold the SAML identifier.
      const binned = (await graphList<{ id: string; displayName: string; tags?: string[] }>('/directory/deletedItems/microsoft.graph.application?$select=id,displayName,tags', { quiet: true }).catch(() => []))
        .filter(isLabTagged)
        .filter((a) => !now.some((d) => d.id === a.id));
      const targets = [...now, ...binned.map((a) => ({ id: a.id, kind: 'application' }))];
      if (!targets.length) return note('Nothing to purge');
      for (const d of targets) await graph('DELETE', `/directory/deletedItems/${d.id}`, undefined, { waitForReplication: true });
      note(`Permanently deleted ${targets.length} object(s)${binned.length ? `, including ${binned.length} TrustBench app(s) an earlier reset left in the recycle bin` : ''}; the identifiers can be reused right away.`);
    });
  } else ctx.skip('purge', 'Kept in Deleted applications / Deleted users for 30 days');
  await ctx.step('local', async (note) => {
    removeLabObjects();
    setSetting('entra.testUsers', null);
    setSetting('entra.drills', null);
    setSetting('rolemodel.entraGroups', null);
    deleteConnection('entra');
    deleteConnection('entra-saml');
    seedDefaults();
    invalidateOidc();
    note('Bootstrap file removed; the entra and entra-saml connections are back to their defaults.');
  });
  trace({ protocol: 'entra-admin', step: 'entra.teardown.complete', level: 'success', summary: `Teardown complete: ${inv.apps.length} app(s) and ${deleteUsers ? inv.users.length : 0} test user(s) deleted${opts.permanent ? ' permanently' : ''}` });
  return { apps: inv.apps.length, users: deleteUsers ? inv.users.length : 0, permanent: !!opts.permanent };
}

export const prefixed = (prefix: string, steps: Array<[string, string]>): Array<[string, string]> => steps.map(([id, l]) => [`${prefix}${id}`, l]);

/** Runs a sub-flow inside a parent job with prefixed step ids. */
export function subContext(ctx: JobContext, prefix: string): JobContext {
  return {
    job: ctx.job,
    step: (id: string, fn: any) => ctx.step(`${prefix}${id}`, fn),
    warn: (id: string, d: string) => ctx.warn(`${prefix}${id}`, d),
    skip: (id: string, d: string) => ctx.skip(`${prefix}${id}`, d),
  } as unknown as JobContext;
}

export type LabAppRef = { key: LabAppKey; appId: string; objectId: string; servicePrincipalId?: string };

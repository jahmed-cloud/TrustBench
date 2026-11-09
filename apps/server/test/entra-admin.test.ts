// Entra admin features against an in-memory fake Microsoft Graph: blueprint bodies, one-button setup,
// repair/adopt, drills, the guard, redaction, teardown and rebuild.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestEnv, startApp } from './helpers.ts';
import { FAKE, createFakeGraph, type FakeGraph } from './fake-graph.ts';
import { GraphError, GuardError, assertLabApp, assertLabServicePrincipal, assertLabUser, explainGraphError, graph, isLabTestUser, setGraphTransport } from '../src/entra-admin/graph.ts';
import { setAdminSessionForTests } from '../src/entra-admin/auth.ts';
import { SETUP_STEPS, TEARDOWN_STEPS, labObjects, runSetup, runTeardown, startJob, testUsers, type Job, type JobContext, type SetupOptions, type TeardownOptions } from '../src/entra-admin/setup.ts';
import { ENTRA_DRILLS, labState, setDrill } from '../src/entra-admin/manage.ts';
import { NAMES, SAML_ENTITY_ID, apiAppBody, appRole, consentPlan, generatePassword, pickGraphPermissionIds, samlAppPatch, testUserBody, webAppBody, webUrls } from '../src/entra-admin/blueprint.ts';
import { assertLabGroup } from '../src/jml/entra.ts';
import { getConnection } from '../src/connections.ts';
import { spCerts } from '../src/saml/sp.ts';
import { pemToBase64Der } from '../src/entra-admin/blueprint.ts';
import { listTrace } from '../src/trace.ts';

const BASE = 'http://localhost:3999';
const GRAPH_IDS = { userRead: 'g-user-read', openid: 'g-openid', profile: 'g-profile', email: 'g-email', offline: 'g-offline' };

async function run(kind: string, steps: Array<[string, string]>, fn: (ctx: JobContext) => Promise<unknown>): Promise<Job> {
  const { job, done } = startJob(kind, steps, fn);
  await done;
  return job;
}
const setup = (o: SetupOptions = {}) => run('setup', SETUP_STEPS, (ctx) => runSetup(ctx, { testUsers: true, ...o }));
const teardown = (o: TeardownOptions = {}) => run('teardown', TEARDOWN_STEPS, (ctx) => runTeardown(ctx, { permanent: true, ...o }));
const statuses = (j: Job) => Object.fromEntries(j.steps.map((s) => [s.id, s.status]));

// ---------------------------------------------------------------- blueprint (pure)

describe('Entra blueprint', () => {
  it('builds the API app with scopes, app roles and the trustbench tag', () => {
    const b = apiAppBody(GRAPH_IDS);
    expect(b.tags).toEqual(['trustbench']);
    expect(b.api.oauth2PermissionScopes.map((s) => s.value)).toEqual(['Lab.Read', 'Lab.Write']);
    expect(b.appRoles.map((r) => [r.value, r.allowedMemberTypes[0]])).toEqual([
      ['Lab.Read.All', 'Application'],
      ['Lab.Write.All', 'Application'],
    ]);
    expect(b.requiredResourceAccess[0]!.resourceAccess).toEqual([{ id: 'g-user-read', type: 'Scope' }]);
  });

  it('keeps the IDs of roles and scopes that already exist (Entra refuses to change them)', () => {
    const existing = { api: { oauth2PermissionScopes: [{ id: 'keep-read', value: 'Lab.Read' } as any] }, appRoles: [appRole('Lab.Read.All', 'x', 'x', 'Application', 'keep-role'), appRole('Custom.Role', 'c', 'c', 'User', 'custom')] };
    const b = apiAppBody(GRAPH_IDS, existing);
    expect(b.api.oauth2PermissionScopes.find((s) => s.value === 'Lab.Read')!.id).toBe('keep-read');
    expect(b.appRoles.find((r) => r.value === 'Lab.Read.All')!.id).toBe('keep-role');
    expect(b.appRoles.find((r) => r.value === 'Custom.Role')!.id).toBe('custom'); // roles added by hand are kept
  });

  it('builds the web app: redirect and logout URLs, user roles, API permissions, client certificate', () => {
    const api = { appId: 'api-app', scopeIds: { read: 's-read', write: 's-write' }, roleIds: { readAll: 'r-read-all' } };
    const b = webAppBody(BASE, GRAPH_IDS, api, { certificate: { keyId: 'k1', base64Der: 'MIIB', displayName: 'CN=x' } });
    const u = webUrls(BASE);
    expect(b.web.redirectUris).toEqual([u.callback, u.loggedOut]);
    expect(b.web.logoutUrl).toBe(u.frontchannel);
    expect(b.appRoles.map((r) => r.value)).toEqual(['Lab.Admin', 'Lab.Editor', 'Lab.Viewer']);
    expect(b.requiredResourceAccess[1]).toEqual({ resourceAppId: 'api-app', resourceAccess: [{ id: 's-read', type: 'Scope' }, { id: 's-write', type: 'Scope' }, { id: 'r-read-all', type: 'Role' }] });
    expect(b.keyCredentials).toEqual([{ keyId: 'k1', type: 'AsymmetricX509Cert', usage: 'Verify', key: 'MIIB', displayName: 'CN=x' }]);
    expect(consentPlan(b)).toEqual([
      { resourceAppId: '00000003-0000-0000-c000-000000000000', scopeIds: ['g-user-read', 'g-openid', 'g-profile', 'g-email', 'g-offline'], roleIds: [] },
      { resourceAppId: 'api-app', scopeIds: ['s-read', 's-write'], roleIds: ['r-read-all'] },
    ]);
  });

  it('builds the SAML patch with the lab identifier and tag', () => {
    const p = samlAppPatch(BASE, undefined);
    expect(p.identifierUris).toEqual([SAML_ENTITY_ID]);
    expect(p.web.redirectUris).toEqual([`${BASE}/saml/entra-saml/acs`]);
    expect(p.tags).toEqual(['trustbench']);
  });

  it('marks test users so the guard recognises them, with strong passwords', () => {
    const body = testUserBody({ key: 'viewer', displayName: 'V', department: 'Sales', jobTitle: 'AM' }, 'lab.test', 'x');
    expect(body.userPrincipalName).toBe('tb-viewer@lab.test');
    expect(isLabTestUser(body)).toBe(true);
    expect(isLabTestUser({ ...body, companyName: 'Contoso' })).toBe(false);
    for (let i = 0; i < 50; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(16);
      for (const re of [/[A-Z]/, /[a-z]/, /[0-9]/, /[!#%+=?@]/]) expect(p).toMatch(re);
    }
  });

  it('refuses a Graph service principal without the permission IDs', () => {
    expect(() => pickGraphPermissionIds({ oauth2PermissionScopes: [] })).toThrow(/permission IDs/);
  });
});

// ---------------------------------------------------------------- setup → drills → repair → teardown (one tenant)

describe('Entra one-button setup against a fake Graph', () => {
  let fake: FakeGraph;

  beforeAll(() => {
    setupTestEnv();
    fake = createFakeGraph({ metadataCertBase64: () => pemToBase64Der(spCerts('fake-entra-idp').signing.certPem) });
    setGraphTransport({ fetch: fake.fetch, sleep: async () => undefined, token: async () => FAKE.token, replicationWaitMs: 0 });
    setAdminSessionForTests({ tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'never-sent-admin-token', scopes: ['Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All', 'User.ReadWrite.All', 'DelegatedPermissionGrant.ReadWrite.All'] });
  });

  afterAll(() => {
    setGraphTransport(null);
    setAdminSessionForTests(null);
  });

  it('creates the apps, consent, test users and role assignments, and imports the connections', async () => {
    const job = await setup();
    expect(job.state, job.error).toBe('done');
    expect(statuses(job)).toEqual({ preflight: 'done', graph: 'done', api: 'done', web: 'done', saml: 'done', consent: 'done', users: 'done', assign: 'done', scim: 'skipped', import: 'done', metadata: 'done' });

    expect(fake.labApps().map((a) => a.displayName).sort()).toEqual([NAMES.api, NAMES.saml, NAMES.web].sort());
    const web = fake.appNamed(NAMES.web)!;
    const api = fake.appNamed(NAMES.api)!;
    const saml = fake.appNamed(NAMES.saml)!;
    expect(web.web.redirectUris).toContain(webUrls(BASE).callback);
    expect(web.keyCredentials).toHaveLength(1);
    expect(api.identifierUris).toEqual([`api://${api.appId}`]);
    expect(saml.identifierUris).toEqual([SAML_ENTITY_ID]);
    const webSp = fake.spOf(web.appId)!;
    const apiSp = fake.spOf(api.appId)!;
    const samlSp = fake.spOf(saml.appId)!;
    for (const sp of [webSp, apiSp, samlSp]) expect(sp.tags).toContain('trustbench');
    expect(samlSp.preferredSingleSignOnMode).toBe('saml');
    expect(samlSp.preferredTokenSigningKeyThumbprint).toMatch(/^[0-9A-F]{40}$/);

    // Admin consent, as "Grant admin consent" would do it
    const grant = (client: string, resource: string) => [...fake.grants.values()].find((g) => g.clientId === client && g.resourceId === resource);
    expect(grant(webSp.id, 'sp-graph')).toMatchObject({ consentType: 'AllPrincipals', scope: 'User.Read openid profile email offline_access' });
    expect(grant(webSp.id, apiSp.id)?.scope).toBe('Lab.Read Lab.Write');
    expect(grant(apiSp.id, 'sp-graph')?.scope).toBe('User.Read');
    expect(fake.assignmentsOn(apiSp.id).map((a) => [a.principalId, fake.roleValue(apiSp.id, a.appRoleId)])).toEqual([[webSp.id, 'Lab.Read.All']]);

    // Test users and their roles on both apps
    expect([...fake.users.values()].filter(isLabTestUser).map((u) => u.userPrincipalName).sort()).toEqual(['tb-admin@lab.test', 'tb-editor@lab.test', 'tb-viewer@lab.test']);
    for (const sp of [webSp, samlSp]) {
      const pairs = fake.assignmentsOn(sp.id).map((a) => `${fake.users.get(a.principalId)?.userPrincipalName}=${fake.roleValue(sp.id, a.appRoleId)}`);
      expect(pairs.sort()).toEqual(['admin@lab.test=Lab.Admin', 'tb-admin@lab.test=Lab.Admin', 'tb-editor@lab.test=Lab.Editor', 'tb-viewer@lab.test=Lab.Viewer']);
    }

    // Saved and imported locally
    const o = labObjects()!;
    expect(o).toMatchObject({ tenantId: FAKE.tenantId, createdBy: FAKE.me.userPrincipalName, web: { appId: web.appId }, saml: { appId: saml.appId, entityId: SAML_ENTITY_ID } });
    const entra = getConnection('entra')!.config as any;
    expect(entra).toMatchObject({ tenantId: FAKE.tenantId, clientId: web.appId, clientSecret: o.web!.secret, apiScope: `api://${api.appId}/Lab.Read` });
    const entraSaml = getConnection('entra-saml')!.config as any;
    expect(entraSaml.idpCert).toContain('BEGIN CERTIFICATE');
    expect(entraSaml.entryPoint).toBe(`https://login.microsoftonline.com/${FAKE.tenantId}/saml2`);
    expect(testUsers()).toHaveLength(3);
    expect(listTrace({ step: 'entra.setup.complete' })).toHaveLength(1);
  });

  it('never writes a client secret, password or token to the trace', () => {
    const all = JSON.stringify(listTrace({ limit: 100_000 }));
    expect(fake.issuedSecrets.length).toBeGreaterThanOrEqual(2);
    for (const s of fake.issuedSecrets) expect(all).not.toContain(s);
    for (const u of testUsers()) expect(all).not.toContain(u.password);
    expect(all).not.toContain(FAKE.token);
    // ...while the calls themselves are still visible to the learner
    expect(listTrace({ protocol: 'entra-admin', step: 'graph.post', limit: 1000 }).some((e) => e.summary.includes('/addPassword'))).toBe(true);
  });

  it('starts healthy: no drill is reported as broken', async () => {
    const s = (await labState()) as any;
    expect(s.setUp).toBe(true);
    expect(s.drills.filter((d: any) => d.broken).map((d: any) => d.id)).toEqual([]);
    expect(s.apps.web.settings).toMatchObject({ redirectUri: true, publicClient: true, enabled: true, assignmentRequired: false });
    expect(s.apps.saml.settings).toMatchObject({ identifierCorrect: true, replyCorrect: true, tokenEncryption: false });
  });

  it('breaks and fixes every drill', async () => {
    const broken = async (id: string) => ((await labState()) as any).drills.find((d: any) => d.id === id).broken;
    for (const d of ENTRA_DRILLS) {
      await setDrill(d.id, true);
      expect(await broken(d.id), `${d.id} after break`).toBe(true);
      await setDrill(d.id, false);
      expect(await broken(d.id), `${d.id} after fix`).toBe(false);
    }
    const s = (await labState()) as any;
    expect(s.drills.filter((d: any) => d.broken)).toEqual([]);
    // the secret fix rotated: exactly one secret left, and TrustBench holds it
    expect(s.apps.web.settings.secrets).toHaveLength(1);
    expect(s.apps.web.settings.secrets[0].inUse).toBe(true);
    expect((getConnection('entra')!.config as any).clientSecret).toBe(fake.issuedSecrets.at(-1));
    // assignment drills put you back exactly once
    for (const name of [NAMES.web, NAMES.saml]) {
      const sp = fake.spOf(fake.appNamed(name)!.appId)!;
      expect(fake.assignmentsOn(sp.id).filter((a) => a.principalId === FAKE.me.id).map((a) => fake.roleValue(sp.id, a.appRoleId))).toEqual(['Lab.Admin']);
    }
    expect(listTrace({ step: 'entra.drill.break', limit: 100 })).toHaveLength(ENTRA_DRILLS.length);
  });

  it('refuses to change objects TrustBench did not create', async () => {
    await expect(assertLabApp('app-payroll')).rejects.toBeInstanceOf(GuardError);
    await expect(assertLabServicePrincipal('sp-payroll')).rejects.toBeInstanceOf(GuardError);
    await expect(assertLabUser('user-ceo')).rejects.toBeInstanceOf(GuardError);
    await expect(assertLabUser('user-impostor')).rejects.toThrow(/not a TrustBench test user/); // tb- prefix alone is not enough
    await expect(assertLabGroup('group-finance')).rejects.toBeInstanceOf(GuardError);

    // A lab app whose tag was removed in the portal is refused too, before anything is written.
    const web = fake.appNamed(NAMES.web)!;
    const webSp = fake.spOf(web.appId)!;
    web.tags = [];
    webSp.tags = [];
    const before = fake.calls.length;
    await expect(setDrill('web-redirect', true)).rejects.toBeInstanceOf(GuardError);
    await expect(setDrill('web-disabled', true)).rejects.toBeInstanceOf(GuardError);
    expect(fake.calls.slice(before).filter((c) => c.method !== 'GET')).toEqual([]);
    web.tags = ['trustbench'];
    webSp.tags = ['trustbench', 'WindowsAzureActiveDirectoryIntegratedApp'];
  });

  it('will not set up twice, and Repair adopts the existing apps without duplicates', async () => {
    const roleIds = () => fake.appNamed(NAMES.web)!.appRoles.map((r: any) => `${r.value}:${r.id}`).sort();
    const before = { roles: roleIds(), users: testUsers().map((u) => u.id).sort(), apps: fake.labApps().map((a) => a.id).sort() };

    const again = await setup();
    expect(again.state).toBe('failed');
    expect(again.error).toMatch(/already exist/);

    const repair = await setup({ adopt: true });
    expect(repair.state, repair.error).toBe('done');
    expect(fake.labApps().map((a) => a.id).sort()).toEqual(before.apps);
    expect(roleIds()).toEqual(before.roles);
    expect(testUsers().map((u) => u.id).sort()).toEqual(before.users);
    expect((getConnection('entra')!.config as any).clientSecret).toBe(labObjects()!.web!.secret);
  });

  it('Repair replaces the secrets TrustBench made instead of piling them up, and keeps hand-made ones', async () => {
    const web = fake.appNamed(NAMES.web)!;
    const api = fake.appNamed(NAMES.api)!;
    web.passwordCredentials.push({ keyId: 'hand-made', displayName: 'CI pipeline', secretText: 'not-ours', endDateTime: new Date(Date.now() + 86400_000).toISOString() });
    for (let i = 0; i < 2; i++) {
      const repair = await setup({ adopt: true });
      expect(repair.state, repair.error).toBe('done');
    }
    const names = (app: any) => app.passwordCredentials.map((p: any) => p.displayName).sort();
    expect(names(web)).toEqual(['CI pipeline', 'trustbench web']);
    expect(names(api)).toEqual(['trustbench on-behalf-of']);
    const o = labObjects()!;
    expect(web.passwordCredentials.find((p: any) => p.displayName === 'trustbench web').keyId).toBe(o.web!.secretKeyId);
    expect((getConnection('entra')!.config as any).clientSecret).toBe(o.web!.secret);
    expect((getConnection('entra')!.config as any).apiClientSecret).toBe(o.api!.secret);
  });

  it('a reset that is not permanent leaves the apps in the recycle bin, where they block a rebuild', async () => {
    fake.groups.set('group-lab', { id: 'group-lab', displayName: 'TrustBench lab-editors', mailNickname: 'tb-lab-editors', description: 'TrustBench lab: birthright group for Marketing', members: [] });
    const soft = await teardown({ permanent: false });
    expect(soft.state, soft.error).toBe('done');
    expect(statuses(soft)).toMatchObject({ apps: 'done', users: 'done', groups: 'done', purge: 'skipped', local: 'done' });
    expect([...fake.deleted.values()].filter((d) => d.kind === 'application')).toHaveLength(3);
    expect(fake.groups.has('group-lab')).toBe(false); // security groups are hard-deleted

    const rebuild = await setup();
    expect(rebuild.state).toBe('failed');
    expect(statuses(rebuild).saml).toBe('failed');
    expect(rebuild.error).toMatch(/recycle bin/);
    // the half-built SAML app is tagged, so the next reset can still remove it
    expect(fake.labApps().map((a) => a.displayName).sort()).toEqual([NAMES.api, NAMES.saml, NAMES.web].sort());
  });

  it('a permanent reset deletes only TrustBench objects, empties the recycle bin of them, and a rebuild works', async () => {
    const job = await teardown();
    expect(job.state, job.error).toBe('done');
    expect(statuses(job)).toMatchObject({ inventory: 'done', apps: 'done', users: 'done', groups: 'done', purge: 'done', local: 'done' });
    expect(job.steps.find((s) => s.id === 'purge')!.detail).toMatch(/earlier reset/);

    expect(fake.labApps()).toEqual([]);
    expect([...fake.users.values()].filter(isLabTestUser)).toEqual([]);
    expect([...fake.deleted.values()].filter((d) => d.tags?.includes('trustbench'))).toEqual([]);
    // Everything that is not TrustBench's is still there
    expect(fake.apps.has('app-payroll') && fake.sps.has('sp-payroll')).toBe(true);
    expect(fake.users.has('user-ceo') && fake.users.has('user-impostor') && fake.users.has(FAKE.me.id)).toBe(true);
    expect(fake.groups.has('group-finance')).toBe(true);
    // and TrustBench forgot the deleted apps
    expect(labObjects()).toBeNull();
    expect(testUsers()).toEqual([]);
    expect((getConnection('entra')?.config as any)?.clientSecret).toBeFalsy();

    const rebuild = await setup({ testUsers: false });
    expect(rebuild.state, rebuild.error).toBe('done');
    expect(statuses(rebuild).users).toBe('skipped');
    expect(fake.labApps()).toHaveLength(3);
    // labState works with no test users (a cleared setting must read back as [], not null)
    expect(((await labState()) as any).testUsers).toEqual([]);
  });

  it('serves status over HTTP without the admin token or test-user passwords', async () => {
    const app = await startApp();
    try {
      const r = await fetch(`${app.base}/api/entra-admin/status`);
      const text = await r.text();
      expect(r.status).toBe(200);
      expect(JSON.parse(text).admin).toMatchObject({ signedIn: true, upn: FAKE.me.userPrincipalName });
      expect(text).not.toContain('never-sent-admin-token');
      for (const s of fake.issuedSecrets) expect(text).not.toContain(s);

      setAdminSessionForTests(null);
      const denied = await fetch(`${app.base}/api/entra-admin/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      expect(denied.status).toBe(401);
    } finally {
      await app.close();
    }
  });
});

// ---------------------------------------------------------------- Graph client behaviour

describe('Graph client', () => {
  let fake: FakeGraph;
  beforeAll(() => {
    setupTestEnv();
    fake = createFakeGraph();
  });
  afterAll(() => setGraphTransport(null));

  it('retries throttled calls after Retry-After', async () => {
    const slept: number[] = [];
    setGraphTransport({ fetch: fake.fetch, sleep: async (ms) => void slept.push(ms), token: async () => FAKE.token, replicationWaitMs: 0 });
    fake.throttleNext(2);
    const me = await graph('GET', '/me');
    expect(me.id).toBe(FAKE.me.id);
    expect(slept).toEqual([1000, 1000]);
  });

  it('turns a rejected token into a "sign in again" error', async () => {
    setGraphTransport({ fetch: fake.fetch, sleep: async () => undefined, token: async () => 'wrong-token', replicationWaitMs: 0 });
    const e = await graph('GET', '/me').catch((x) => x);
    expect(e).toBeInstanceOf(GraphError);
    expect(e.status).toBe(401);
    expect(explainGraphError(e)).toMatch(/Sign in as the admin again/);
  });
});

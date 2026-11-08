// Role model and joiner / mover / leaver on Entra ID, against the fake Microsoft Graph (a tenant without
// Entra ID P1 first, then with it) and the fake KDC agent. Covers the guard on groups and users too.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupTestEnv, startApp } from './helpers.ts';
import { FAKE, createFakeGraph, type FakeGraph } from './fake-graph.ts';
import { createFakeKdc, type FakeKdc } from './fake-keycloak.ts';
import { setGraphTransport } from '../src/entra-admin/graph.ts';
import { setAdminSessionForTests } from '../src/entra-admin/auth.ts';
import { SETUP_STEPS, labObjects, runSetup, startJob } from '../src/entra-admin/setup.ts';
import { pemToBase64Der } from '../src/entra-admin/blueprint.ts';
import { spCerts } from '../src/saml/sp.ts';
import { DEFAULT_MODEL, type RoleModel } from '../src/jml/rolemodel.ts';
import { getPolicy } from '../src/rbac.ts';
import { listResources } from '../src/scim/store.ts';
import { listTrace } from '../src/trace.ts';

const KDC_URL = 'http://kdc.fake:7001';
const UPN = `tb-jml@${FAKE.domain}`;
const realFetch = globalThis.fetch;

/** Global fetch for these tests: the KDC agent URL goes to the fake, the local test app to the network, anything else is refused at once. */
function offlineFetch(kdc: FakeKdc) {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(KDC_URL)) return kdc.fetch(input, init);
    if (url.startsWith('http://127.0.0.1:')) return realFetch(input, init);
    return Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`offline test: ${new URL(url).host}`), { code: 'ECONNREFUSED' }) }));
  };
}
const ADMIN = { tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'never-sent-admin-token', scopes: ['Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All', 'User.ReadWrite.All', 'Group.ReadWrite.All'] };

const graphOpts = { p1: false, metadataCertBase64: () => pemToBase64Der(spCerts('fake-entra-idp').signing.certPem) };
let fake: FakeGraph;
let kdcFake: FakeKdc;
let app: Awaited<ReturnType<typeof startApp>>;
let web = '';
let saml = '';

beforeAll(async () => {
  process.env.KDC_AGENT_URL = KDC_URL;
  setupTestEnv();
  fake = createFakeGraph(graphOpts);
  kdcFake = createFakeKdc();
  setGraphTransport({ fetch: fake.fetch, sleep: async () => undefined, token: async () => FAKE.token, replicationWaitMs: 0 });
  setAdminSessionForTests(ADMIN);
  vi.stubGlobal('fetch', offlineFetch(kdcFake));
  const { job, done } = startJob('setup', SETUP_STEPS, (ctx) => runSetup(ctx, { testUsers: false }));
  await done;
  expect(job.state, job.error).toBe('done');
  web = labObjects()!.web!.servicePrincipalId!;
  saml = labObjects()!.saml!.servicePrincipalId;
  app = await startApp();
});

afterAll(async () => {
  await app?.close();
  vi.unstubAllGlobals();
  setGraphTransport(null);
  setAdminSessionForTests(null);
  delete process.env.KDC_AGENT_URL;
});

async function api(method: string, path: string, body?: unknown) {
  const r = await realFetch(`${app.base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}
const step = (id: string, department?: string) => api('POST', `/api/lifecycle/jml/entra/${id}`, department ? { department } : {});
const checks = (out: any): Record<string, string> => Object.fromEntries(out.checks.map((c: any) => [c.id, c.status]));
const jordan = () => [...fake.users.values()].find((u) => u.userPrincipalName === UPN);
/** Role values assigned to the user on a service principal. */
const rolesOn = (sp: string, principalId: string) => fake.assignmentsOn(sp).filter((a) => a.principalId === principalId).map((a) => fake.roleValue(sp, a.appRoleId)).sort();
const groupsOf = (userId: string) => [...fake.groups.values()].filter((g) => (g.members ?? []).includes(userId)).map((g) => g.mailNickname).sort();
const scimJordan = () => listResources('User').find((u) => u.data.userName === UPN);
const labGroupCount = () => [...fake.groups.values()].filter((g) => String(g.description ?? '').startsWith('TrustBench lab')).length;

// ---------------------------------------------------------------- role model → Entra

describe('role model applied to Entra ID (no P1)', () => {
  const apply = (model: RoleModel) => api('POST', '/api/lifecycle/model/apply', { model, entra: true });

  it('creates marked tb- groups, maps their object IDs, and warns once that group assignment needs P1', async () => {
    const r = await apply(DEFAULT_MODEL);
    expect(r.status).toBe(200);
    const res = r.body.results as Array<{ target: string; status: string; detail: string }>;
    expect(res.find((x) => x.target === 'Entra app roles')?.status).toBe('done');
    const warnings = res.filter((x) => x.status === 'warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.detail).toMatch(/needs Entra ID P1 or P2; the joiner \/ mover \/ leaver scenario assigns users directly/);

    for (const rule of DEFAULT_MODEL.rules) {
      const g = fake.groupByNick(`tb-${rule.group}`)!;
      expect(g.displayName).toBe(`TrustBench ${rule.group}`);
      expect(g.description).toMatch(/^TrustBench lab: birthright group for /);
      expect(g.securityEnabled).toBe(true);
      expect(getPolicy().groupRoleMap[g.id]).toEqual(rule.roles); // Entra's groups claim carries object IDs
      expect(getPolicy().groupRoleMap[rule.group]).toEqual(rule.roles);
    }
    expect(Object.keys((await api('GET', '/api/lifecycle/model')).body.entraGroups).sort()).toEqual(['lab-admins', 'lab-editors', 'lab-viewers']);
    expect(fake.assignmentsOn(web).filter((a) => a.principalType === 'Group')).toEqual([]);
  });

  it('a second apply reuses the groups', async () => {
    const before = labGroupCount();
    await apply(DEFAULT_MODEL);
    expect(labGroupCount()).toBe(before);
  });

  it('adds a new role to both apps without touching the existing ones', async () => {
    const appRoleIds = (which: 'web' | 'saml'): Record<string, string> => Object.fromEntries(fake.apps.get(labObjects()![which]!.objectId)!.appRoles.map((r: any) => [r.value, r.id]));
    const before = appRoleIds('web');
    const model: RoleModel = { roles: [...DEFAULT_MODEL.roles, { value: 'Lab.Auditor', displayName: 'Lab Auditor', description: 'Reads the audit log.' }], rules: DEFAULT_MODEL.rules };
    const r = await apply(model);
    expect(r.body.results.find((x: any) => x.target === 'Entra app roles').detail).toBe('Added Lab.Auditor to the web and SAML apps');
    const after = appRoleIds('web');
    for (const [value, id] of Object.entries(before)) expect(after[value]).toBe(id); // role IDs never change
    expect(after['Lab.Auditor']).toBeTruthy();
    expect(appRoleIds('saml')['Lab.Auditor']).toBeTruthy();
    await api('POST', '/api/lifecycle/model/reset');
  });

  it("refuses to adopt a tenant group that has a rule's tb- name but no TrustBench marker", async () => {
    const finance = { ...fake.groups.get('group-finance')! };
    const model: RoleModel = { roles: DEFAULT_MODEL.roles, rules: [...DEFAULT_MODEL.rules, { department: 'Finance', group: 'finance', roles: ['Lab.Viewer'] }] };
    const r = await apply(model);
    const entra = r.body.results.find((x: any) => x.target === 'Entra ID');
    expect(entra.status).toBe('failed');
    expect(entra.detail).toMatch(/tb-finance already exists and was not created by TrustBench/);
    expect(r.body.results.find((x: any) => x.target === 'TrustBench RBAC policy').status).toBe('done');
    expect(fake.groups.get('group-finance')).toEqual(finance);
    expect(fake.assignmentsOn(web).some((a) => a.principalId === 'group-finance')).toBe(false);
    await api('POST', '/api/lifecycle/model/apply', { model: DEFAULT_MODEL, entra: true });
  });
});

// ---------------------------------------------------------------- joiner / mover / leaver on Entra

describe('joiner, mover, leaver, rehire and clean-up on Entra ID', () => {
  let password = '';
  let id = '';

  it('needs a signed-in admin', async () => {
    setAdminSessionForTests(null);
    const r = await step('joiner', 'Marketing');
    setAdminSessionForTests(ADMIN);
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/Connect an Entra admin first/);
  });

  it('will not delete a tenant user that squats on the tb-jml name', async () => {
    fake.users.set('user-squatter', { id: 'user-squatter', userPrincipalName: UPN, displayName: 'Someone else', companyName: 'Contoso', accountEnabled: true });
    const writes = () => fake.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/users')).length;
    const before = writes();
    const r = await step('joiner', 'Marketing');
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/tb-jml@lab\.test already exists in the tenant and TrustBench did not create it/);
    expect(writes()).toBe(before); // refused before any write
    expect(fake.users.get('user-squatter')?.displayName).toBe('Someone else');
    expect(fake.deleted.has('user-squatter')).toBe(false);
    fake.users.delete('user-squatter');
    await api('POST', '/api/lifecycle/jml/entra/forget');
    kdcFake.principals.clear();
  });

  it('joiner in Marketing: marked tb- user, birthright group, direct role on both apps, Kerberos, SCIM', async () => {
    const r = await step('joiner', 'Marketing');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const out = r.body;
    password = out.state.password;
    const u = jordan()!;
    id = u.id;
    expect(out.state.username).toBe(UPN);
    expect(u.companyName).toBe('TrustBench lab');
    expect(u.department).toBe('Marketing');
    expect(u.passwordProfile).toBeUndefined(); // the fake, like Graph, never returns it
    expect(groupsOf(id)).toEqual(['tb-lab-editors']);
    expect(rolesOn(web, id)).toEqual(['Lab.Editor']);
    expect(rolesOn(saml, id)).toEqual(['Lab.Editor']);
    expect(kdcFake.get('jordan-entra')).toEqual({ password, locked: false });
    expect(getPolicy().kerberosRoleMap['jordan-entra@LAB.LOCAL']).toEqual(['Lab.Editor']);
    expect(scimJordan()!.data.externalId).toBe(id);
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass' });
    expect(out.facts.roleSources).toEqual([{ role: 'Lab.Editor', source: 'direct assignment' }]);
  });

  it('never writes the password into the trace', () => {
    expect(JSON.stringify(listTrace({ limit: 5000 }))).not.toContain(password);
  });

  it('mover to Sales: department, group and both app roles move', async () => {
    const out = (await step('mover', 'Sales')).body;
    expect(out.state.stage).toBe('moved');
    expect(jordan()!.department).toBe('Sales');
    expect(groupsOf(id)).toEqual(['tb-lab-viewers']);
    expect(rolesOn(web, id)).toEqual(['Lab.Viewer']);
    expect(rolesOn(saml, id)).toEqual(['Lab.Viewer']);
    expect(getPolicy().kerberosRoleMap['jordan-entra@LAB.LOCAL']).toEqual(['Lab.Viewer']);
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass' });
  });

  it('leaver: sign-in blocked, sessions revoked, groups and roles removed, Kerberos locked, SCIM inactive', async () => {
    const out = (await step('leaver')).body;
    expect(out.state.stage).toBe('left');
    const u = jordan()!;
    expect(u.accountEnabled).toBe(false);
    expect(u.signInSessionsValidFromDateTime).toBeTruthy();
    expect(groupsOf(id)).toEqual([]);
    expect(rolesOn(web, id)).toEqual([]);
    expect(rolesOn(saml, id)).toEqual([]);
    expect(kdcFake.get('jordan-entra')?.locked).toBe(true);
    expect(scimJordan()!.data.active).toBe(false);
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass', revoked: 'info' });
    expect(out.log.join(' ')).toMatch(/Access tokens already issued stay valid until they expire/);
  });

  it('rehire: same account back in Sales', async () => {
    const out = (await step('rehire')).body;
    expect(jordan()!.id).toBe(id);
    expect(jordan()!.accountEnabled).toBe(true);
    expect(groupsOf(id)).toEqual(['tb-lab-viewers']);
    expect(rolesOn(web, id)).toEqual(['Lab.Viewer']);
    expect(kdcFake.get('jordan-entra')?.locked).toBe(false);
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass' });
  });

  it('clean-up deletes the user permanently, and nothing else', async () => {
    const others = [...fake.users.keys()].filter((k) => k !== id).sort();
    const out = (await step('cleanup')).body;
    expect(out.state.stage).toBe('none');
    expect(jordan()).toBeUndefined();
    expect(fake.deleted.has(id)).toBe(false); // purged from the recycle bin too
    expect([...fake.users.keys()].sort()).toEqual(others);
    expect(kdcFake.get('jordan-entra')).toBeUndefined();
    expect(scimJordan()).toBeUndefined();
  });
});

// ---------------------------------------------------------------- with Entra ID P1

describe('role model applied to Entra ID (with P1)', () => {
  it('assigns each birthright group its roles on both apps, and the joiner gets them twice over', async () => {
    graphOpts.p1 = true;
    const r = await api('POST', '/api/lifecycle/model/apply', { model: DEFAULT_MODEL, entra: true });
    expect(r.body.results.filter((x: any) => x.status === 'warning')).toEqual([]);
    const editors = fake.groupByNick('tb-lab-editors')!;
    expect(rolesOn(web, editors.id)).toEqual(['Lab.Editor']);
    expect(rolesOn(saml, editors.id)).toEqual(['Lab.Editor']);
    expect(r.body.results.find((x: any) => x.target === 'Group TrustBench lab-editors').detail).toBe(`${editors.id} → web Lab.Editor, SAML Lab.Editor`);

    const out = (await step('joiner', 'Marketing')).body;
    expect(out.facts.roleSources).toEqual([
      { role: 'Lab.Editor', source: 'direct assignment' },
      { role: 'Lab.Editor', source: 'group TrustBench lab-editors' },
    ]);
    expect(checks(out)).toMatchObject({ roles: 'pass' });
    const moved = (await step('mover', 'IT')).body;
    expect([...new Set(moved.facts.roleSources.map((s: any) => s.role))]).toEqual(['Lab.Admin']); // no Lab.Editor left through the old group
    await step('cleanup');
    graphOpts.p1 = false;
  });
});

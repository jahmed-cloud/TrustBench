// Role model and joiner / mover / leaver on Keycloak, against an in-memory Keycloak admin API and KDC agent:
// the Keycloak client (token cache, dropped-socket retry, error causes), applying the model, and every JML step
// checked in Keycloak, the KDC, the SCIM store, the RBAC policy and the lab sessions.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setupTestEnv, startApp } from './helpers.ts';
import { createFakeKdc, createFakeKeycloak, type FakeKdc, type FakeKeycloak } from './fake-keycloak.ts';
import { KeycloakError, isReachable, kc, networkCause, setKeycloakTransport } from '../src/jml/keycloak.ts';
import { DEFAULT_MODEL, type RoleModel } from '../src/jml/rolemodel.ts';
import { jmlPassword } from '../src/jml/scenario.ts';
import { getPolicy } from '../src/rbac.ts';
import { listResources } from '../src/scim/store.ts';
import { getDb } from '../src/db.ts';
import { listTrace } from '../src/trace.ts';

const KDC_URL = 'http://kdc.fake:7001';
const KDC_PASSWORD_RE = /^[A-Za-z0-9!#%^*()_+=\-.,:~]{8,64}$/;
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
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

let kcFake: FakeKeycloak;
let kdcFake: FakeKdc;
let app: Awaited<ReturnType<typeof startApp>>;

beforeAll(async () => {
  process.env.KDC_AGENT_URL = KDC_URL;
  setupTestEnv();
  kcFake = createFakeKeycloak();
  kdcFake = createFakeKdc({ token: 'trustbench-internal-dev-token' });
  setKeycloakTransport({ fetch: kcFake.fetch });
  // kdc() in kerberos/routes.ts uses the global fetch: send the KDC agent's URL to the fake, everything else through.
  vi.stubGlobal('fetch', offlineFetch(kdcFake));
  app = await startApp();
});

afterAll(async () => {
  await app?.close();
  vi.unstubAllGlobals();
  setKeycloakTransport(null);
  delete process.env.KDC_AGENT_URL;
});

async function api(method: string, path: string, body?: unknown) {
  const r = await realFetch(`${app.base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}
const step = (id: string, department?: string) => api('POST', `/api/lifecycle/jml/keycloak/${id}`, department ? { department } : {});
const checks = (out: any): Record<string, string> => Object.fromEntries(out.checks.map((c: any) => [c.id, c.status]));
const scimJordan = () => listResources('User').find((u) => u.data.userName === 'kc-jml');
const scimMembers = (group: string) => ((listResources('Group').find((g) => g.data.displayName === group)?.data.members ?? []) as Array<{ value: string }>).map((m) => m.value);
const krbRoles = () => getPolicy().kerberosRoleMap['jordan-kc@LAB.LOCAL'];

/** A TrustBench browser session holding identities, as the OIDC callback would store it. */
function addLabSession(sid: string, identities: Record<string, unknown>) {
  getDb().prepare('INSERT OR REPLACE INTO sessions (sid, data, expires) VALUES (?, ?, ?)').run(sid, JSON.stringify({ cookie: {}, identities }), Date.now() + 3_600_000);
}
const labSession = (sid: string) => JSON.parse((getDb().prepare('SELECT data FROM sessions WHERE sid = ?').get(sid) as { data: string }).data);

// ---------------------------------------------------------------- Keycloak admin client

describe('Keycloak admin client', () => {
  it('signs in once and reuses the admin token', async () => {
    setKeycloakTransport({ fetch: kcFake.fetch });
    const before = kcFake.state.tokenRequests;
    for (let i = 0; i < 3; i++) await kc('GET', '/users?username=nobody&exact=true');
    expect(kcFake.state.tokenRequests - before).toBe(1);
  });

  it('retries once when the pooled socket was closed by Keycloak', async () => {
    await kc('GET', '/users?username=nobody&exact=true'); // token cached: the drop hits the admin call itself
    const handled = () => kcFake.calls.filter((c) => c.path.startsWith('/admin/realms/trustbench/users?')).length;
    const before = handled();
    kcFake.dropNext(1);
    await expect(kc('GET', '/users?username=nobody&exact=true')).resolves.toEqual([]);
    expect(kcFake.state.dropped).toBe(1);
    expect(handled() - before).toBe(1);
  });

  it('gives up after a second dropped socket and names the cause', async () => {
    kcFake.dropNext(2);
    const e = await kc('GET', '/users?username=nobody&exact=true').catch((x) => x);
    expect(e).toBeInstanceOf(KeycloakError);
    expect(e.status).toBe(503);
    expect(e.message).toMatch(/^Keycloak GET \/users failed: UND_ERR_SOCKET\. Is it running\? docker compose --profile test up -d$/);
  });

  it('does not retry a refused connection, and says so', async () => {
    let attempts = 0;
    setKeycloakTransport({ fetch: (i, init) => (attempts++, kcFake.fetch(i, init)) });
    kcFake.setDown(true);
    try {
      const e = await kc('GET', '/users').catch((x) => x);
      expect(e).toBeInstanceOf(KeycloakError);
      expect(e.message).toMatch(/admin sign-in failed: ECONNREFUSED/);
      expect(attempts).toBe(1);
      expect(await isReachable()).toBe(false);
    } finally {
      kcFake.setDown(false);
      setKeycloakTransport({ fetch: kcFake.fetch });
    }
    expect(await isReachable()).toBe(true);
  });

  it('reports a timeout as a timeout', async () => {
    setKeycloakTransport({ fetch: async () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError')) });
    const e = await kc('GET', '/users').catch((x) => x);
    expect(e.message).toMatch(/admin sign-in failed: timed out/);
    setKeycloakTransport({ fetch: kcFake.fetch });
    expect(networkCause(new Error('plain'))).toBe('plain');
  });

  it('a wrong admin password is a 401 that points at .env', async () => {
    const other = createFakeKeycloak({ adminPassword: 'not-the-default' });
    setKeycloakTransport({ fetch: other.fetch });
    const e = await kc('GET', '/users').catch((x) => x);
    expect(e).toBeInstanceOf(KeycloakError);
    expect(e.status).toBe(401);
    expect(e.message).toMatch(/KEYCLOAK_ADMIN_PASSWORD/);
    setKeycloakTransport({ fetch: kcFake.fetch });
  });

  it("passes on Keycloak's own error message and traces it", async () => {
    await kc('POST', '/groups', { name: 'dup-test' });
    const e = await kc('POST', '/groups', { name: 'dup-test' }).catch((x) => x);
    expect(e.status).toBe(409);
    expect(e.message).toBe("Keycloak POST /groups: Top level group named 'dup-test' already exists.");
    const ev = listTrace({ protocol: 'lifecycle', step: 'keycloak.admin', limit: 500 }).find((t) => t.level === 'error');
    expect(ev?.summary).toMatch(/POST \/groups → 409/);
    kcFake.groups.delete(kcFake.groupNamed('dup-test')!.id);
  });
});

// ---------------------------------------------------------------- role model → Keycloak

describe('role model applied to Keycloak', () => {
  const withSales = (roles: string[]): RoleModel => ({ ...DEFAULT_MODEL, rules: DEFAULT_MODEL.rules.map((r) => (r.department === 'Sales' ? { ...r, roles } : r)) });
  const apply = async (model: RoleModel) => {
    const r = await api('POST', '/api/lifecycle/model/apply', { model, keycloak: true });
    expect(r.status).toBe(200);
    return r.body.results.find((x: any) => x.target.startsWith('Keycloak'));
  };
  const groupRoles = (name: string) => [...kcFake.groupNamed(name)!.roles].sort();

  it('creates the realm roles and the birthright groups with their roles', async () => {
    const res = await apply(DEFAULT_MODEL);
    expect(res.status, res.detail).toBe('done');
    for (const r of DEFAULT_MODEL.roles) expect(kcFake.roles.has(r.value)).toBe(true);
    expect(groupRoles('lab-admins')).toEqual(['Lab.Admin']);
    expect(groupRoles('lab-editors')).toEqual(['Lab.Editor']);
    expect(groupRoles('lab-viewers')).toEqual(['Lab.Viewer']);
    expect(getPolicy().groupRoleMap['lab-editors']).toEqual(['Lab.Editor']);
  });

  it('is idempotent: a second apply changes nothing and creates no duplicates', async () => {
    const before = { groups: kcFake.groups.size, roles: kcFake.roles.size };
    const res = await apply(DEFAULT_MODEL);
    expect(res.status).toBe('done');
    expect(res.detail).not.toMatch(/changed/);
    expect({ groups: kcFake.groups.size, roles: kcFake.roles.size }).toEqual(before);
  });

  it('updates a group when its rule changes, and leaves roles it does not manage alone', async () => {
    kcFake.roles.set('Custom.Hand', { id: 'custom-hand', name: 'Custom.Hand', description: 'added in the admin console' });
    kcFake.groupNamed('lab-viewers')!.roles.add('Custom.Hand');
    const up = await apply(withSales(['Lab.Viewer', 'Lab.Editor']));
    expect(up.detail).toMatch(/lab-viewers → Lab\.Viewer, Lab\.Editor \(changed\)/);
    expect(groupRoles('lab-viewers')).toEqual(['Custom.Hand', 'Lab.Editor', 'Lab.Viewer']);
    const down = await apply(DEFAULT_MODEL);
    expect(down.detail).toMatch(/lab-viewers → Lab\.Viewer \(changed\)/);
    expect(groupRoles('lab-viewers')).toEqual(['Custom.Hand', 'Lab.Viewer']);
  });

  it('when Keycloak is down: Keycloak fails with the cause, the RBAC policy is still written', async () => {
    kcFake.setDown(true);
    setKeycloakTransport({ fetch: kcFake.fetch }); // drop the cached token so the sign-in is attempted
    try {
      const r = await api('POST', '/api/lifecycle/model/apply', { model: DEFAULT_MODEL, keycloak: true });
      const byTarget = Object.fromEntries(r.body.results.map((x: any) => [x.target, x]));
      expect(byTarget['Keycloak realm trustbench'].status).toBe('failed');
      expect(byTarget['Keycloak realm trustbench'].detail).toMatch(/ECONNREFUSED/);
      expect(byTarget['TrustBench RBAC policy'].status).toBe('done');
      expect((await api('GET', '/api/lifecycle/model')).body.targets.keycloak).toBe(false);
    } finally {
      kcFake.setDown(false);
    }
    expect((await api('GET', '/api/lifecycle/model')).body.targets.keycloak).toBe(true);
  });
});

// ---------------------------------------------------------------- joiner / mover / leaver / rehire / cleanup

describe('joiner, mover, leaver, rehire and clean-up on Keycloak', () => {
  let password = '';
  let userId = '';

  beforeAll(async () => {
    await api('POST', '/api/lifecycle/model/reset');
    await api('POST', '/api/lifecycle/model/apply', { model: DEFAULT_MODEL, keycloak: true });
  });

  it('refuses steps out of order, unknown departments, targets and steps', async () => {
    const s = await api('GET', '/api/lifecycle/jml/keycloak');
    expect(s.body.state.stage).toBe('none');
    expect(s.body.checks).toEqual([]);
    expect((await step('mover', 'Sales')).status).toBe(409);
    const noRule = await step('joiner', 'Finance');
    expect(noRule.status).toBe(400);
    expect(noRule.body.error).toMatch(/No birthright rule for department "Finance"/);
    expect((await api('POST', '/api/lifecycle/jml/okta/joiner', {})).status).toBe(400);
    expect((await api('POST', '/api/lifecycle/jml/keycloak/promote', {})).status).toBe(404);
    expect(kcFake.userNamed('kc-jml')).toBeUndefined();
  });

  it('joiner in Marketing: account, birthright group, Kerberos principal, SCIM record, all checks pass', async () => {
    const r = await step('joiner', 'Marketing');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const out = r.body;
    expect(out.state.stage).toBe('joined');
    password = out.state.password;
    expect(password).toHaveLength(16);
    expect(password).toMatch(KDC_PASSWORD_RE);

    const u = kcFake.userNamed('kc-jml')!;
    userId = u.id;
    expect(out.state.directoryId).toBe(u.id);
    expect(u.enabled).toBe(true);
    expect(kcFake.groupNames(u)).toEqual(['lab-editors']);
    expect(u.credentials).toEqual([{ type: 'password', value: password, temporary: false }]);

    expect(kdcFake.get('jordan-kc')).toEqual({ password, locked: false });
    expect(krbRoles()).toEqual(['Lab.Editor']);

    const sc = scimJordan()!;
    expect(sc.data.active).toBe(true);
    expect(sc.data.externalId).toBe(u.id);
    expect(sc.data.roles).toEqual([{ value: 'Lab.Editor' }]);
    expect(sc.data[ENTERPRISE].department).toBe('Marketing');
    expect(scimMembers('lab-editors')).toEqual([sc.id]);

    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass', 'lab-sessions': 'pass' });
    expect(out.facts.nextToken.roles).toEqual(['Lab.Editor']); // the built-in default roles are filtered out
    expect(Object.fromEntries(out.facts.decisions.map((d: any) => [d.resource, d.allowed]))).toEqual({ viewer: true, editor: true, admin: false });
  });

  it('never writes the password into the trace', async () => {
    const all = JSON.stringify(listTrace({ limit: 2000 }));
    expect(all).not.toContain(password);
    const created = listTrace({ protocol: 'lifecycle', step: 'keycloak.admin', limit: 500 }).find((t) => /POST \/users → 201/.test(t.summary));
    expect((created?.payload as any)?.request?.credentials).toBe('[redacted]');
  });

  it('a second joiner is refused', async () => {
    expect((await step('joiner', 'Sales')).status).toBe(409);
  });

  it('mover to Sales: group, roles, Kerberos map and SCIM follow; old lab sessions are flagged', async () => {
    expect((await step('mover', 'Marketing')).body.error).toMatch(/already in Marketing/);
    addLabSession('sess-jordan', {
      'oidc:keycloak': { key: 'oidc:keycloak', protocol: 'oidc', connection: 'keycloak', provider: 'keycloak', subject: userId, roles: ['Lab.Editor'], groups: ['lab-editors'], claims: { preferred_username: 'kc-jml' }, signedInAt: new Date().toISOString() },
      'oidc:entra': { key: 'oidc:entra', protocol: 'oidc', connection: 'entra', provider: 'entra', subject: 'someone-else', roles: ['Lab.Admin'], groups: [], claims: { preferred_username: 'admin@lab.test' }, signedInAt: new Date().toISOString() },
    });

    const out = (await step('mover', 'Sales')).body;
    expect(out.state.stage).toBe('moved');
    expect(out.log.join(' ')).toMatch(/removed from group lab-editors/);
    expect(kcFake.groupNames(kcFake.userNamed('kc-jml')!)).toEqual(['lab-viewers']);
    expect(krbRoles()).toEqual(['Lab.Viewer']);
    const sc = scimJordan()!;
    expect(sc.data.roles).toEqual([{ value: 'Lab.Viewer' }]);
    expect(scimMembers('lab-editors')).toEqual([]);
    expect(scimMembers('lab-viewers')).toEqual([sc.id]);

    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass', 'lab-sessions': 'warn' });
    expect(out.checks.find((c: any) => c.id === 'lab-sessions').detail).toMatch(/still hold Lab\.Editor/);
  });

  it('leaver: disabled, Keycloak sessions ended, groups removed, Kerberos locked, SCIM inactive, lab session ended', async () => {
    kcFake.signIn('kc-jml');
    const before = (await api('GET', '/api/lifecycle/jml/keycloak')).body;
    expect(before.facts.idpSessions).toBe(1);

    const out = (await step('leaver')).body;
    expect(out.state.stage).toBe('left');
    const u = kcFake.userNamed('kc-jml')!;
    expect(u.enabled).toBe(false);
    expect(kcFake.sessions.get(u.id)).toBeUndefined();
    expect(kcFake.groupNames(u)).toEqual([]);
    expect(kdcFake.get('jordan-kc')?.locked).toBe(true);
    expect(krbRoles()).toBeUndefined();
    expect(scimJordan()!.data.active).toBe(false);
    expect(scimJordan()!.data.roles).toEqual([]);

    const sess = labSession('sess-jordan');
    expect(Object.keys(sess.identities)).toEqual(['oidc:entra']); // only Jordan's identity is removed
    expect(out.log.join(' ')).toMatch(/Ended 1 TrustBench session/);

    // "pass" means each protocol now refuses Jordan, as a leaver should.
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass', 'lab-sessions': 'pass', 'idp-sessions': 'info' });
    expect(out.state.password).toBe(password); // still shown, to try the refused sign-in
  });

  it('rehire keeps the department, re-enables and unlocks', async () => {
    const out = (await step('rehire')).body;
    expect(out.state.stage).toBe('rehired');
    expect(out.state.department).toBe('Sales');
    const u = kcFake.userNamed('kc-jml')!;
    expect(u.id).toBe(userId); // same account
    expect(u.enabled).toBe(true);
    expect(kcFake.groupNames(u)).toEqual(['lab-viewers']);
    expect(kdcFake.get('jordan-kc')).toEqual({ password, locked: false });
    expect(krbRoles()).toEqual(['Lab.Viewer']);
    expect(scimJordan()!.data.active).toBe(true);
    expect(checks(out)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass' });
  });

  it('clean-up deletes the user everywhere and keeps the history', async () => {
    const out = (await step('cleanup')).body;
    expect(out.state.stage).toBe('none');
    expect(out.state.password).toBeUndefined();
    expect(kcFake.userNamed('kc-jml')).toBeUndefined();
    expect(kdcFake.get('jordan-kc')).toBeUndefined();
    expect(scimJordan()).toBeUndefined();
    expect(krbRoles()).toBeUndefined();
    expect(out.state.history.map((h: any) => h.step)).toEqual(['joiner', 'mover', 'leaver', 'rehire', 'cleanup']);
  });

  it('a step that fails half-way says why, keeps what was done, and can be run again', async () => {
    kdcFake.state.down = true;
    const failed = await step('joiner', 'IT');
    kdcFake.state.down = false;
    expect(failed.status).toBe(503);
    expect(failed.body.error).toMatch(/KDC agent is not reachable \(ECONNREFUSED\)/);
    expect((await api('GET', '/api/lifecycle/jml/keycloak')).body.state.stage).toBe('none');
    const ev = listTrace({ protocol: 'lifecycle', step: 'jml.joiner', limit: 50 }).find((t) => t.level === 'error' && /KDC agent/.test(t.summary));
    expect((ev?.payload as any).done.join(' ')).toMatch(/Keycloak: user kc-jml created/);
    const partial = kcFake.userNamed('kc-jml')!.id;

    const again = await step('joiner', 'IT');
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const users = [...kcFake.users.values()].filter((u) => u.username === 'kc-jml');
    expect(users).toHaveLength(1);
    expect(users[0]!.id).not.toBe(partial); // the half-made account was replaced, not duplicated
    expect(kcFake.groupNames(users[0]!)).toEqual(['lab-admins']);
    expect(checks(again.body)).toMatchObject({ signin: 'pass', roles: 'pass', scim: 'pass', kerberos: 'pass' });
    await step('cleanup');
  });

  it('generates passwords that every system accepts', () => {
    for (let i = 0; i < 200; i++) {
      const p = jmlPassword();
      expect(p).toHaveLength(16);
      expect(p).toMatch(KDC_PASSWORD_RE);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[0-9]/);
    }
  });
});

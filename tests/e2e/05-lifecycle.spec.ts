// Role model + joiner / mover / leaver / rehire against the offline Keycloak and the MIT KDC:
// each step is checked where it matters - the sign-in, the roles claim, RBAC, Kerberos and the lab session.
import { expect, test, type Page } from '@playwright/test';
import { keycloakLogin, resetLab, session } from './helpers.ts';

const PRINCIPAL = 'jordan-kc@LAB.LOCAL';
let password = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  const svc = (await (await request.get('/api/services')).json()) as Array<{ name: string; ok: boolean }>;
  test.skip(!svc.find((s) => s.name.startsWith('keycloak'))?.ok, 'Keycloak (profile "test") is not running');
  await resetLab(request);
  await request.post('/api/lifecycle/model/reset');
  const model = (await (await request.get('/api/lifecycle/model')).json()).model;
  const applied = await (await request.post('/api/lifecycle/model/apply', { data: { model, keycloak: true } })).json();
  const kc = applied.results.find((r: any) => r.target.startsWith('Keycloak'));
  expect(kc?.status, kc?.detail).toBe('done');
  // Start from nobody, whatever an earlier run left behind.
  const s = await (await request.get('/api/lifecycle/jml/keycloak')).json();
  if (s.state.stage !== 'none') await request.post('/api/lifecycle/jml/keycloak/cleanup');
});

async function step(page: Page, id: string, department?: string) {
  const r = await page.request.post(`/api/lifecycle/jml/keycloak/${id}`, { data: department ? { department } : {} });
  expect(r.ok(), await r.text()).toBeTruthy();
  const out = await r.json();
  // What the lifecycle page shows: every protocol agrees with the step just run (real Keycloak, KDC and SCIM store).
  if (out.state.stage !== 'none') {
    for (const id of ['signin', 'roles', 'scim', 'kerberos']) {
      const c = out.checks.find((x: any) => x.id === id);
      expect(c?.status, `${id}: ${c?.detail}`).toBe('pass');
    }
  }
  return out;
}

async function signInAsJordan(page: Page) {
  await page.context().clearCookies();
  await page.goto('/oidc/keycloak/login?prompt=login');
  await keycloakLogin(page, { username: 'kc-jml', password });
}

async function kerberos(page: Page, body: Record<string, unknown>) {
  return (await page.request.post('/api/kerberos/run', { data: body })).json();
}

test('joiner in Marketing: account, birthright group, Lab.Editor at sign-in, Kerberos works', async ({ page }) => {
  const out = await step(page, 'joiner', 'Marketing');
  expect(out.state.stage).toBe('joined');
  expect(out.state.department).toBe('Marketing');
  password = out.state.password;
  expect(password).toHaveLength(16);
  expect(out.log.join(' ')).toMatch(/member of lab-editors/);

  await signInAsJordan(page);
  await page.waitForURL(/status=signed-in/);
  const id = (await session(page)).identities.find((i) => i.key === 'oidc:keycloak')!;
  expect(id.roles).toContain('Lab.Editor');
  expect((await page.request.get('/api/rbac/resource/editor?identity=oidc:keycloak')).status()).toBe(200);
  expect((await page.request.get('/api/rbac/resource/admin?identity=oidc:keycloak')).status()).toBe(403);

  await kerberos(page, { action: 'kdestroy' });
  const k = await kerberos(page, { action: 'kinit', principal: PRINCIPAL, password });
  expect(k.exitCode, k.stderr).toBe(0);
  const who = await kerberos(page, { action: 'curl', host: 'krb-app.lab.local', path: '/whoami' });
  expect(who.stdout).toContain(PRINCIPAL);
});

test('mover to Sales: the next sign-in carries Lab.Viewer instead of Lab.Editor', async ({ page }) => {
  const out = await step(page, 'mover', 'Sales');
  expect(out.state.stage).toBe('moved');
  expect(out.log.join(' ')).toMatch(/removed from group lab-editors/);

  await signInAsJordan(page);
  await page.waitForURL(/status=signed-in/);
  const id = (await session(page)).identities.find((i) => i.key === 'oidc:keycloak')!;
  expect(id.roles).toContain('Lab.Viewer');
  expect(id.roles).not.toContain('Lab.Editor');
  expect((await page.request.get('/api/rbac/resource/editor?identity=oidc:keycloak')).status()).toBe(403);
});

test('leaver: lab session ended, Keycloak refuses the sign-in, Kerberos refuses a ticket', async ({ page }) => {
  await signInAsJordan(page);
  await page.waitForURL(/status=signed-in/);
  expect((await session(page)).identities.some((i) => i.key === 'oidc:keycloak')).toBe(true);

  const out = await step(page, 'leaver');
  expect(out.state.stage).toBe('left');
  expect((await session(page)).identities.some((i) => i.key === 'oidc:keycloak')).toBe(false);

  await page.goto('/oidc/keycloak/login?prompt=login');
  await keycloakLogin(page, { username: 'kc-jml', password });
  await expect(page.getByText(/Account is disabled/i)).toBeVisible();

  await kerberos(page, { action: 'kdestroy' });
  const k = await kerberos(page, { action: 'kinit', principal: PRINCIPAL, password });
  expect(k.exitCode).not.toBe(0);
  expect(`${k.stderr}${k.stdout}`).toMatch(/revoked/i);
});

test('rehire, then clean up', async ({ page }) => {
  const out = await step(page, 'rehire');
  expect(out.state.stage).toBe('rehired');
  await signInAsJordan(page);
  await page.waitForURL(/status=signed-in/);
  expect((await session(page)).identities.find((i) => i.key === 'oidc:keycloak')!.roles).toContain('Lab.Viewer');
  await kerberos(page, { action: 'kdestroy' });
  expect((await kerberos(page, { action: 'kinit', principal: PRINCIPAL, password })).exitCode).toBe(0);

  const gone = await step(page, 'cleanup');
  expect(gone.state.stage).toBe('none');
  await page.context().clearCookies();
  await page.goto('/oidc/keycloak/login?prompt=login');
  await keycloakLogin(page, { username: 'kc-jml', password });
  await expect(page.getByText(/Invalid username or password/i)).toBeVisible();
});

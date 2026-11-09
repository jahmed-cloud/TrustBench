// OIDC against the offline Keycloak: sign-in, roles claim, RBAC allow/deny, API token, logout flavours.
import { expect, test } from '@playwright/test';
import { KC_USERS, keycloakLogin, resetLab, session } from './helpers.ts';

test.beforeAll(async ({ request }) => {
  const svc = (await (await request.get('/api/services')).json()) as Array<{ name: string; ok: boolean }>;
  test.skip(!svc.find((s) => s.name.startsWith('keycloak'))?.ok, 'Keycloak (profile "test") is not running');
  await resetLab(request);
});

test('viewer signs in, gets Lab.Viewer, viewer area allowed, admin denied, then RP logout', async ({ page }) => {
  await page.goto('/oidc/keycloak/login');
  await keycloakLogin(page, KC_USERS.viewer);
  await page.waitForURL(/\/test\/oidc\?conn=keycloak&status=signed-in/);
  await expect(page.getByText('Signed in', { exact: true }).first()).toBeVisible();

  const s = await session(page);
  const id = s.identities.find((i) => i.key === 'oidc:keycloak')!;
  expect(id.roles).toContain('Lab.Viewer');

  expect((await page.request.get('/api/rbac/resource/viewer?identity=oidc:keycloak')).status()).toBe(200);
  const denied = await page.request.get('/api/rbac/resource/admin?identity=oidc:keycloak');
  expect(denied.status()).toBe(403);
  expect((await denied.json()).decision.reason).toMatch(/DENY/);

  // Server-rendered protected page
  await page.goto('/protected/admin?identity=oidc:keycloak');
  await expect(page.getByRole('heading', { name: /403 Forbidden/ })).toBeVisible();

  // Local logout keeps the IdP session: the next sign-in is silent.
  await page.goto('/oidc/keycloak/logout?mode=local');
  await page.waitForURL(/status=logged-out-local/);
  await page.goto('/oidc/keycloak/login');
  await page.waitForURL(/status=signed-in/);

  // RP-initiated logout ends the Keycloak session too.
  await page.goto('/oidc/keycloak/logout?mode=idp');
  const confirm = page.locator('#kc-logout');
  await Promise.race([page.waitForURL(/status=logged-out-idp/), confirm.waitFor().then(() => confirm.click())]);
  await page.waitForURL(/status=logged-out-idp/);
  await page.goto('/oidc/keycloak/login');
  await expect(page.locator('#username')).toBeVisible();
});

test('admin gets an API token and calls the lab API (200), Graph-style misuse gives 401', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto('/oidc/keycloak/login');
  await keycloakLogin(page, KC_USERS.admin);
  await page.waitForURL(/status=signed-in/);
  expect((await page.request.get('/api/rbac/resource/admin?identity=oidc:keycloak')).status()).toBe(200);

  const tok = await page.request.post('/api/oauth2/keycloak/api-token', { data: { write: false } });
  expect(tok.ok(), await tok.text()).toBeTruthy();
  const call = await (await page.request.post('/api/oauth2/keycloak/call', { data: { token: 'api', method: 'GET', path: '/data' } })).json();
  expect(call.status, JSON.stringify(call.body)).toBe(200);
  const write = await (await page.request.post('/api/oauth2/keycloak/call', { data: { token: 'api', method: 'POST', path: '/data' } })).json();
  expect(write.status).toBe(403);
  const idTok = await (await page.request.post('/api/oauth2/keycloak/call', { data: { token: 'id_token', method: 'GET', path: '/data' } })).json();
  expect(idTok.status).toBe(401);

  const cc = await page.request.post('/api/oauth2/keycloak/client-credentials', { data: {} });
  expect(cc.ok(), await cc.text()).toBeTruthy();
  const ccCall = await (await page.request.post('/api/oauth2/keycloak/call', { data: { token: 'client_credentials', method: 'GET', path: '/data' } })).json();
  expect(ccCall.status, JSON.stringify(ccCall.body)).toBe(200);
});

test('cp1 is merged into the claims request; invalid claims JSON is refused before the redirect', async ({ request }) => {
  const res = await request.get(`/oidc/keycloak/login?cp1=1&claims=${encodeURIComponent('{"id_token":{"auth_time":{"essential":true}}}')}`, { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  const claims = JSON.parse(new URL(res.headers().location!).searchParams.get('claims')!);
  expect(claims).toEqual({ id_token: { auth_time: { essential: true } }, access_token: { xms_cc: { values: ['cp1'] } } });

  const bad = await request.get('/oidc/keycloak/login?cp1=1&claims=%7Bnot-json', { maxRedirects: 0 });
  expect(bad.headers().location).toMatch(/\/test\/oidc\?conn=keycloak&status=error&event=\d+/);
});

test('user without roles is denied everywhere', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto('/oidc/keycloak/login?prompt=login');
  await keycloakLogin(page, KC_USERS.norole);
  await page.waitForURL(/status=signed-in/);
  const m = await (await page.request.get('/api/rbac/matrix')).json();
  const row = m.rows.find((r: any) => r.subject.key === 'oidc:keycloak');
  expect(row.decisions.every((d: any) => !d.allowed)).toBeTruthy();
});

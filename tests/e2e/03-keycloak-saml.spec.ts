// SAML against the offline Keycloak: metadata import, SP-initiated SSO, checks, RBAC, single logout, drill.
import { expect, test } from '@playwright/test';
import { KC_USERS, keycloakLogin, resetLab, session } from './helpers.ts';

test.beforeAll(async ({ request }) => {
  const svc = (await (await request.get('/api/services')).json()) as Array<{ name: string; ok: boolean }>;
  test.skip(!svc.find((s) => s.name.startsWith('keycloak'))?.ok, 'Keycloak (profile "test") is not running');
  await resetLab(request);
  const imp = await request.post('/api/saml/keycloak-saml/import-metadata', { data: {} });
  expect(imp.ok(), await imp.text()).toBeTruthy();
});

test('SP-initiated SAML sign-in as editor, assertion validated, RBAC from SAML role attribute, SLO', async ({ page }) => {
  await page.goto('/saml/keycloak-saml/login');
  await keycloakLogin(page, KC_USERS.editor);
  await page.waitForURL(/\/test\/saml\?conn=keycloak-saml&status=signed-in/);

  const id = (await session(page)).identities.find((i) => i.key === 'saml:keycloak-saml')!;
  expect(id.saml.idpInitiated).toBe(false);
  expect(id.roles).toContain('Lab.Editor'); // granted through the lab-editors group
  expect(id.saml.checks.filter((c: any) => c.status === 'fail')).toHaveLength(0);

  await expect(page.getByRole('button', { name: /Validation checks/ })).toBeVisible();
  expect((await page.request.get('/api/rbac/resource/editor?identity=saml:keycloak-saml')).status()).toBe(200);
  expect((await page.request.get('/api/rbac/resource/admin?identity=saml:keycloak-saml')).status()).toBe(403);

  await page.goto('/saml/keycloak-saml/logout?mode=idp');
  await page.waitForURL(/status=logged-out-idp/);
  expect((await session(page)).identities.find((i) => i.key === 'saml:keycloak-saml')).toBeUndefined();
  const trace = (await (await page.request.get('/api/trace?protocol=saml')).json()) as Array<{ step: string; level: string }>;
  expect(trace.some((e) => e.step === 'saml.logout.request')).toBeTruthy();
  expect(trace.some((e) => e.step === 'saml.logout.response')).toBeTruthy();
});

test('drill: wrong audience is rejected with an explanation', async ({ page }) => {
  await page.request.put('/api/drills/keycloak-saml', { data: { samlWrongAudience: true } });
  await page.goto('/saml/keycloak-saml/login');
  await keycloakLogin(page, KC_USERS.viewer);
  await page.waitForURL(/status=error&event=\d+/);
  await expect(page.getByText('The flow failed')).toBeVisible();
  const ev = Number(new URL(page.url()).searchParams.get('event'));
  const e = await (await page.request.get(`/api/trace/${ev}`)).json();
  expect(`${e.summary} ${e.payload.explanation}`).toMatch(/audience/i);
  await page.request.put('/api/drills/keycloak-saml', { data: {} });
});

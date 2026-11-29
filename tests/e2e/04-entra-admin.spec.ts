// Entra ID admin page, Reset dialog, sign-in debugger and flow designer - offline (no tenant, no admin).
// Nothing here changes a saved setup app: the form is only submitted with invalid values, which the server refuses.
import { expect, test } from '@playwright/test';

test.beforeAll(async ({ request }) => {
  // Ask the Azure CLI agent first: if it holds a sign-in, the server adopts it as the admin (as the page would),
  // and that must happen before deciding to skip. Otherwise a server restart makes the first test adopt it mid-run.
  await request.get('/api/entra-admin/cli/status');
  const s = await (await request.get('/api/entra-admin/status')).json();
  test.skip(s.admin?.signedIn, 'An Entra admin is signed in to this lab; these tests expect no admin.');
});

test('the Entra ID admin page offers both sign-in routes and the CLI start command', async ({ page, request }) => {
  await page.goto('/entra');
  await expect(page.getByRole('heading', { name: 'Entra ID admin' })).toBeVisible();
  await expect(page.getByText('A · Your setup app')).toBeVisible();
  await expect(page.getByText('B · Azure CLI (device code)')).toBeVisible();
  await expect(page.getByText(/\/entra-admin\/callback$/).first()).toBeVisible(); // redirect URI to register

  const cli = await (await request.get('/api/entra-admin/cli/status')).json();
  test.skip(cli.reachable, 'The entra-cli agent (profile tools) is running here.');
  await expect(page.getByText('The Azure CLI agent is not running')).toBeVisible();
  await expect(page.getByText('docker compose --profile tools up -d entra-cli').first()).toBeVisible();
  const login = await request.post('/api/entra-admin/cli/login', { data: {} });
  expect(login.status()).toBe(503);
  expect((await login.json()).error).toMatch(/--profile tools up -d entra-cli/);
});

test('the setup app form refuses bad IDs and a secret ID instead of the secret value', async ({ page, request }) => {
  await page.goto('/entra');
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: /A · Your setup app/ }) });
  await card.getByLabel('Directory (tenant) ID').fill('not a tenant');
  await card.getByLabel('Application (client) ID').fill('abc');
  await card.getByLabel('Client secret value').fill('11111111-2222-3333-4444-555555555555');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/must be a GUID or a verified domain/)).toBeVisible();
  await expect(page.getByText(/Application \(client\) ID must be a GUID/)).toBeVisible();
  await expect(page.getByText(/looks like the secret ID/)).toBeVisible();

  const r = await request.put('/api/entra-admin/setup-app', { data: { tenantId: 'x', clientId: 'y', clientSecret: '' } });
  expect(r.status()).toBe(400);
});

test('admin actions need a signed-in admin, and status never carries a token', async ({ request }) => {
  for (const [method, path] of [
    ['post', '/api/entra-admin/setup'],
    ['post', '/api/entra-admin/teardown'],
    ['get', '/api/entra-admin/state'],
    ['post', '/api/entra-admin/drills/web-redirect'],
  ] as const) {
    const r = await request[method](path, method === 'post' ? { data: {} } : undefined);
    expect(r.status(), `${method} ${path}`).toBe(401);
  }
  const status = await (await request.get('/api/entra-admin/status')).json();
  expect(status.admin).toEqual({ signedIn: false });
  expect(JSON.stringify(status)).not.toMatch(/accessToken|refreshToken/);
  expect(['', '••••••••']).toContain(status.setupApp.clientSecret); // empty or masked, never the value
  expect((await request.post('/api/admin/reset', { data: { mode: 'everything' } })).status()).toBe(401);
});

test('Reset dialog: "Everything, including Entra" is disabled without an admin', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Reset lab/ }).click();
  await expect(page.getByRole('heading', { name: 'Reset the lab' })).toBeVisible();
  const everything = page.locator('label').filter({ hasText: 'Everything, including Entra' });
  await expect(everything.getByRole('radio')).toBeDisabled();
  await expect(everything.getByText(/Needs an Entra admin/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Reset the lab' })).toBeHidden();
});

test('sign-in debugger explains an AADSTS error and links to the fix', async ({ page }) => {
  await page.goto('/debug');
  await page.getByPlaceholder(/AADSTS…/).fill("AADSTS50011: The redirect URI 'https://localhost:8443/oidc/entra/callbak' specified in the request does not match the redirect URIs configured for the application.");
  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByText(/AADSTS50011: /).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Redirect URI \/ Reply URL/ })).toHaveAttribute('href', '/entra?tab=settings');
});

test('flow designer recommends the device code grant for a device without a browser', async ({ page }) => {
  await page.goto('/flows');
  await page.getByRole('button', { name: /Device without a browser/ }).click();
  await expect(page.getByText('Device authorization grant (device code)')).toBeVisible();
  await expect(page.getByText('Sequence', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Daemon \/ background job/ }).click();
  await expect(page.getByText('Client credentials (certificate preferred over secret)')).toBeVisible();
});

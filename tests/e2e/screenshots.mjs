// README screenshots, taken from a running lab with the offline Keycloak (profile "test") and NO Entra tenant.
// The repo is public: never run this against a lab that holds a real tenant's setup.
//
//   docker compose -p tbshots --env-file .env.example --profile test up -d --build   # throwaway lab, fresh volumes
//   cd tests/e2e && node screenshots.mjs [outDir]                                       # default ../../docs/images
//   docker compose -p tbshots --profile test down -v
//
// Signs in with the Keycloak practice users from helpers.ts (they exist only in the local Keycloak container).
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.LAB_URL ?? 'https://localhost:8443';
const OUT = resolve(process.argv[2] ?? fileURLToPath(new URL('../../docs/images', import.meta.url)));
const FULL = process.env.FULL === '1'; // full-page shots, for choosing what to show
const USERS = { admin: ['kc-admin', 'Admin-Lab-Pass1'] };
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
const page = await context.newPage();

async function keycloakLogin([username, password]) {
  await page.waitForURL(/localhost:8180\/realms\/trustbench\/|localhost:8443\//);
  if (page.url().includes(':8180/')) {
    await page.locator('#username').fill(username);
    await page.locator('#password').fill(password);
    await page.locator('#kc-login').click();
  }
}

/** Saves the 1440x900 viewport (FULL=1: the whole page). scrollTo: a locator to bring near the top first. */
async function shot(name, { scrollTo } = {}) {
  await page.waitForLoadState('networkidle');
  if (scrollTo && !FULL) {
    const box = await scrollTo.boundingBox();
    if (box) await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, box.y - 100));
  }
  await page.waitForTimeout(400);
  const path = `${OUT}/${name}.png`;
  await page.screenshot({ path, fullPage: FULL });
  console.log('saved', path);
}

// A clean lab first, so every shot starts from the same state; the SAML connection needs Keycloak's metadata.
await page.request.post('/api/admin/reset', { data: { mode: 'lab' } });
const imp = await page.request.post('/api/saml/keycloak-saml/import-metadata', { data: {} });
if (!imp.ok()) throw new Error('SAML metadata import failed: ' + (await imp.text()));

await page.goto('/');
await shot('dashboard');

await page.goto('/labs');
await shot('guided-labs');

await page.goto('/oidc/keycloak/login');
await keycloakLogin(USERS.admin);
await page.waitForURL(/\/test\/oidc\?conn=keycloak&status=signed-in/);
await shot('openid-connect');

// Keycloak's SSO session from the OIDC sign-in signs SAML in without a form: single sign-on across protocols.
await page.goto('/saml/keycloak-saml/login');
await page.waitForURL(/\/test\/saml\?conn=keycloak-saml&status=signed-in/);
await shot('saml', { scrollTo: page.getByText(/Signed in as kc-admin/).first() });

await page.goto('/trace');
await shot('protocol-trace');

await page.goto('/debug');
await page.getByPlaceholder(/AADSTS…/).fill("AADSTS50011: The redirect URI 'https://localhost:8443/oidc/entra/callbak' specified in the request does not match the redirect URIs configured for the application.");
await page.getByRole('button', { name: 'Analyze' }).click();
await page.getByText(/AADSTS50011: /).first().waitFor();
await shot('sign-in-debugger');

await page.goto('/flows');
await page.getByRole('button', { name: /Device without a browser/ }).click();
await page.getByText('Device authorization grant (device code)').waitFor();
await shot('flow-designer');

await page.goto('/entra');
await shot('entra-admin');

await browser.close();

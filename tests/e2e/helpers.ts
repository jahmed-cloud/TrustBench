import { expect, type APIRequestContext, type Page } from '@playwright/test';

// Test users from infra/keycloak/realm-trustbench.json (exist only in the local Keycloak container).
export const KC_USERS = {
  admin: { username: 'kc-admin', password: 'Admin-Lab-Pass1' },
  editor: { username: 'kc-editor', password: 'Editor-Lab-Pass1' },
  viewer: { username: 'kc-viewer', password: 'Viewer-Lab-Pass1' },
  norole: { username: 'kc-norole', password: 'Norole-Lab-Pass1' },
};

export async function resetLab(request: APIRequestContext, mode: 'lab' | 'factory' = 'lab') {
  const r = await request.post('/api/admin/reset', { data: { mode } });
  expect(r.ok()).toBeTruthy();
  return r.json();
}

/** Fills the Keycloak login form if it is shown (it is skipped when an SSO session exists). */
export async function keycloakLogin(page: Page, user: { username: string; password: string }) {
  await page.waitForURL(/localhost:8180\/realms\/trustbench\/|localhost:8443\//);
  if (page.url().includes(':8180/')) {
    await page.locator('#username').fill(user.username);
    await page.locator('#password').fill(user.password);
    await page.locator('#kc-login').click();
  }
}

export async function session(page: Page) {
  const r = await page.request.get('/api/session');
  return (await r.json()) as { identities: Array<{ key: string; roles: string[]; protocol: string; provider: string; subject: string; email?: string; saml?: any }> };
}

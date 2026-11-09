// Entra admin sign-in. Two ways to get a Microsoft Graph token, one interface (getGraphToken):
//   setup-app : the owner's own "TrustBench - Setup" app registration, auth code + PKCE in the browser
//   azure-cli : the real Azure CLI in the entra-cli container, device code
// Admin tokens live in this process only: never in the database, never sent to the browser.
import type { Request } from 'express';
import * as client from 'openid-client';
import { cfg } from '../config.ts';
import { MASK } from '../connections.ts';
import { getSetting, setSetting } from '../settings.ts';
import { safeDecodeJwt } from '../tools/jwt.ts';
import { trace } from '../trace.ts';

declare module 'express-session' {
  interface SessionData {
    entraAdminTx?: { state: string; nonce: string; codeVerifier: string; createdAt: number };
  }
}

export type AdminSource = 'setup-app' | 'azure-cli';
export type SetupAppConfig = { tenantId: string; clientId: string; clientSecret: string };

type AdminSession = {
  source: AdminSource;
  tenantId: string;
  userId: string;
  upn: string;
  name: string;
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
  scopes: string[];
  signedInAt: string;
};

let current: AdminSession | null = null;

export class AdminAuthError extends Error {
  status = 401;
}

const SETTING = 'entraAdmin.app';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

export const setupRedirectUri = () => `${cfg().publicBaseUrl}/entra-admin/callback`;
export const SETUP_SCOPES = 'https://graph.microsoft.com/.default openid profile offline_access';

/** Delegated Microsoft Graph permissions the setup app needs, and what each one is for. */
export const SETUP_PERMISSIONS = [
  { value: 'Application.ReadWrite.All', why: 'Create, change and delete the TrustBench app registrations and enterprise apps' },
  { value: 'AppRoleAssignment.ReadWrite.All', why: 'Assign users and groups to app roles; grant application permissions (admin consent)' },
  { value: 'DelegatedPermissionGrant.ReadWrite.All', why: 'Grant delegated permissions for the lab apps (admin consent)' },
  { value: 'User.ReadWrite.All', why: 'Create, change and delete the optional tb- test users (joiner / mover / leaver)' },
  { value: 'Group.ReadWrite.All', why: 'Create lab groups and change membership (role model, mover scenarios)' },
  { value: 'Synchronization.ReadWrite.All', why: 'Configure and run SCIM provisioning to TrustBench' },
  { value: 'AuditLog.Read.All', why: 'Read sign-in logs in the sign-in debugger (needs Entra ID P1)' },
  { value: 'Directory.Read.All', why: 'Read your directory roles, domains and groups for the preflight checks' },
  { value: 'Policy.Read.ConditionalAccess', why: 'Read-only: see which Conditional Access policy applied to a lab sign-in (sign-in debugger). TrustBench never creates or changes CA policies' },
] as const;

// ---------------------------------------------------------------- setup app config

export function getSetupApp(): SetupAppConfig | null {
  const s = getSetting<SetupAppConfig | null>(SETTING, null);
  return s?.tenantId && s?.clientId && s?.clientSecret ? s : null;
}

export function setupAppSummary() {
  const s = getSetting<Partial<SetupAppConfig> | null>(SETTING, null);
  return { configured: !!getSetupApp(), tenantId: s?.tenantId ?? '', clientId: s?.clientId ?? '', clientSecret: s?.clientSecret ? MASK : '', redirectUri: setupRedirectUri(), permissions: SETUP_PERMISSIONS };
}

export function saveSetupApp(input: Partial<SetupAppConfig>) {
  const existing = getSetting<Partial<SetupAppConfig> | null>(SETTING, null);
  const tenantId = String(input.tenantId ?? '').trim();
  const clientId = String(input.clientId ?? '').trim();
  const secretIn = String(input.clientSecret ?? '').trim();
  const clientSecret = !secretIn || secretIn === MASK ? String(existing?.clientSecret ?? '') : secretIn;
  const errors: string[] = [];
  if (!GUID.test(tenantId) && !DOMAIN.test(tenantId)) errors.push('Directory (tenant) ID must be a GUID or a verified domain such as contoso.onmicrosoft.com.');
  if (!GUID.test(clientId)) errors.push('Application (client) ID must be a GUID (App registration → Overview).');
  if (!clientSecret) errors.push('Paste the client secret *value* (Certificates & secrets → New client secret), not the secret ID.');
  if (GUID.test(clientSecret)) errors.push('That looks like the secret ID (a GUID). Copy the secret Value column instead.');
  if (errors.length) throw Object.assign(new Error(errors.join(' ')), { status: 400 });
  setSetting(SETTING, { tenantId, clientId, clientSecret });
  configCache = null;
  return setupAppSummary();
}

export function clearSetupApp() {
  setSetting(SETTING, null);
  configCache = null;
  if (current?.source === 'setup-app') current = null;
}

let configCache: { key: string; config: Promise<client.Configuration> } | null = null;

function setupConfig(app: SetupAppConfig): Promise<client.Configuration> {
  const key = `${app.tenantId}:${app.clientId}:${app.clientSecret.length}`;
  if (configCache?.key === key) return configCache.config;
  const config = (async () => {
    const url = `https://login.microsoftonline.com/${app.tenantId}/v2.0/.well-known/openid-configuration`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Discovery returned HTTP ${res.status} for tenant "${app.tenantId}" - check the tenant ID.`);
    const metadata = (await res.json()) as client.ServerMetadata;
    const c = new client.Configuration(metadata, app.clientId, { client_secret: app.clientSecret }, client.ClientSecretPost(app.clientSecret));
    c.timeout = 15;
    return c;
  })();
  configCache = { key, config };
  config.catch(() => (configCache = null));
  return config;
}

function scopesOf(accessToken: string) {
  const claims = safeDecodeJwt(accessToken)?.claims ?? {};
  return String(claims.scp ?? '').split(' ').filter(Boolean);
}

function sessionFromToken(source: AdminSource, accessToken: string, extra: { expiresAt?: number; refreshToken?: string; idClaims?: Record<string, unknown> }): AdminSession {
  const c = { ...(safeDecodeJwt(accessToken)?.claims ?? {}), ...(extra.idClaims ?? {}) } as Record<string, any>;
  return {
    source,
    tenantId: String(c.tid ?? ''),
    userId: String(c.oid ?? ''),
    upn: String(c.preferred_username ?? c.upn ?? c.unique_name ?? ''),
    name: String(c.name ?? ''),
    accessToken,
    expiresAt: extra.expiresAt ?? (Number(c.exp) ? Number(c.exp) * 1000 : Date.now() + 3_000_000),
    refreshToken: extra.refreshToken,
    scopes: scopesOf(accessToken),
    signedInAt: new Date().toISOString(),
  };
}

export async function beginSetupAppLogin(req: Request) {
  const app = getSetupApp();
  if (!app) throw Object.assign(new Error('Save the setup app (tenant ID, client ID, secret) first.'), { status: 400 });
  const config = await setupConfig(app);
  const state = client.randomState();
  const nonce = client.randomNonce();
  const codeVerifier = client.randomPKCECodeVerifier();
  req.session.entraAdminTx = { state, nonce, codeVerifier, createdAt: Date.now() };
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: setupRedirectUri(),
    response_type: 'code',
    scope: SETUP_SCOPES,
    state,
    nonce,
    prompt: 'select_account',
    code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
  });
  trace({ protocol: 'entra-admin', step: 'admin.login.start', direction: 'out', summary: 'Admin sign-in with the TrustBench setup app (auth code + PKCE)', payload: { url: url.toString(), parameters: Object.fromEntries(url.searchParams) } });
  return url.toString();
}

export async function completeSetupAppLogin(req: Request) {
  const tx = req.session.entraAdminTx;
  delete req.session.entraAdminTx;
  const app = getSetupApp();
  if (!tx || !app) throw new Error('No admin sign-in in progress (the session cookie did not come back). Start again from the Entra admin page.');
  if (req.query.error) throw new Error(`${req.query.error}: ${req.query.error_description ?? ''}`);
  const config = await setupConfig(app);
  const tokens = await client.authorizationCodeGrant(config, new URL(`${cfg().publicBaseUrl}${req.originalUrl}`), { pkceCodeVerifier: tx.codeVerifier, expectedState: tx.state, expectedNonce: tx.nonce, idTokenExpected: true });
  current = sessionFromToken('setup-app', tokens.access_token, { expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000, refreshToken: tokens.refresh_token, idClaims: tokens.claims() as Record<string, unknown> });
  trace({ protocol: 'entra-admin', step: 'admin.login.complete', direction: 'in', level: 'success', summary: `Admin signed in: ${current.upn} (tenant ${current.tenantId})`, payload: { scopes: current.scopes } });
  return adminStatus();
}

// ---------------------------------------------------------------- Azure CLI agent

async function agent<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(`${cfg().entraCliUrl}${path}`, {
      method,
      headers: { 'x-internal-token': cfg().internalToken, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw Object.assign(new Error('The Azure CLI agent is not running. Start it with: docker compose --profile tools up -d entra-cli'), { status: 503, agentDown: true });
  }
  const json = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok) throw Object.assign(new Error(json.error ?? `Azure CLI agent returned HTTP ${resp.status}`), { status: resp.status });
  return json as T;
}

export type CliStatus = { reachable: boolean; state: 'signed-out' | 'pending' | 'signed-in' | 'error' | 'unreachable'; message?: string; userCode?: string; verificationUri?: string; tenantId?: string; user?: string; error?: string };

export async function cliStatus(): Promise<CliStatus> {
  try {
    const s = await agent<Omit<CliStatus, 'reachable'>>('GET', '/status');
    if (s.state === 'signed-in' && current?.source !== 'azure-cli') await adoptCliSession();
    return { reachable: true, ...s };
  } catch (e: any) {
    return { reachable: false, state: 'unreachable', error: e.message };
  }
}

export async function cliLogin(tenant?: string): Promise<CliStatus> {
  if (tenant && !GUID.test(tenant) && !DOMAIN.test(tenant)) throw Object.assign(new Error('Tenant must be a GUID or a domain name.'), { status: 400 });
  const s = await agent<Omit<CliStatus, 'reachable'>>('POST', '/login', { tenant: tenant || undefined });
  trace({ protocol: 'entra-admin', step: 'admin.cli.device_code', summary: `Azure CLI device code: open ${s.verificationUri ?? 'https://microsoft.com/devicelogin'} and enter ${s.userCode ?? '(code pending)'}` });
  return { reachable: true, ...s };
}

async function cliToken() {
  const t = await agent<{ accessToken: string; expiresOn?: number }>('GET', '/token');
  return { accessToken: t.accessToken, expiresAt: t.expiresOn ? t.expiresOn * 1000 : undefined };
}

async function adoptCliSession() {
  const t = await cliToken();
  current = sessionFromToken('azure-cli', t.accessToken, { expiresAt: t.expiresAt });
  trace({ protocol: 'entra-admin', step: 'admin.login.complete', direction: 'in', level: 'success', summary: `Admin signed in through the Azure CLI: ${current.upn} (tenant ${current.tenantId})`, payload: { scopes: current.scopes } });
}

// ---------------------------------------------------------------- shared

/** Returns a valid Graph access token for the signed-in admin, refreshing it when it is about to expire. */
export async function getGraphToken(): Promise<string> {
  if (!current) throw new AdminAuthError('No Entra admin is signed in. Connect an admin on the Entra admin page first.');
  if (current.expiresAt - Date.now() > 120_000) return current.accessToken;
  if (current.source === 'azure-cli') {
    const t = await cliToken();
    current = { ...current, accessToken: t.accessToken, expiresAt: t.expiresAt ?? Date.now() + 3_000_000, scopes: scopesOf(t.accessToken) };
    return current.accessToken;
  }
  const app = getSetupApp();
  if (!app || !current.refreshToken) {
    current = null;
    throw new AdminAuthError('The admin session expired. Sign in again.');
  }
  const config = await setupConfig(app);
  const tokens = await client.refreshTokenGrant(config, current.refreshToken, { scope: SETUP_SCOPES });
  current = { ...current, accessToken: tokens.access_token, refreshToken: tokens.refresh_token ?? current.refreshToken, expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000, scopes: scopesOf(tokens.access_token) };
  return current.accessToken;
}

export function adminStatus() {
  if (!current) return { signedIn: false as const };
  const { accessToken: _a, refreshToken: _r, ...safe } = current;
  return { signedIn: true as const, ...safe };
}

export function adminTenantId() {
  return current?.tenantId ?? '';
}

export function adminUserId() {
  return current?.userId ?? '';
}

/**
 * True when the admin token has any of these delegated permissions. Directory.AccessAsUser.All (the Azure CLI's token)
 * counts as all directory permissions, but not as Policy.*: Graph only accepts the policy permissions themselves
 * for Conditional Access data (it silently leaves appliedConditionalAccessPolicies out of sign-in logs otherwise).
 */
export function hasScope(...anyOf: string[]) {
  const wildcardOk = !anyOf.every((s) => s.startsWith('Policy.'));
  return !!current && current.scopes.some((s) => anyOf.includes(s) || (wildcardOk && s === 'Directory.AccessAsUser.All'));
}

export async function signOutAdmin() {
  const was = current;
  current = null;
  if (was?.source === 'azure-cli') await agent('POST', '/logout').catch(() => undefined);
  trace({ protocol: 'entra-admin', step: 'admin.logout', level: 'info', summary: was ? `Admin ${was.upn} signed out of TrustBench (tokens dropped from memory).` : 'No admin was signed in.' });
}

/** Test hook: install a fake admin session. */
export function setAdminSessionForTests(s: Partial<AdminSession> | null) {
  current = s ? { source: 'setup-app', tenantId: 't', userId: 'me', upn: 'admin@lab.test', name: 'Lab Admin', accessToken: 'test', expiresAt: Date.now() + 3_600_000, scopes: ['Application.ReadWrite.All'], signedInAt: new Date().toISOString(), ...s } : null;
}

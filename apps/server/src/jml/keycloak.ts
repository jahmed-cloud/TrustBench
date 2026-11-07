// Minimal Keycloak admin REST client for the offline lab (realm "trustbench").
// Signs in to the master realm with the lab's bootstrap admin (password grant, admin-cli), over the compose network.
import { cfg } from '../config.ts';
import { trace } from '../trace.ts';

export const KC_REALM = 'trustbench';

type Transport = { fetch: typeof fetch };
let transport: Transport = { fetch: (i, init) => fetch(i, init) };
let token: { value: string; exp: number } | null = null;

/** Tests swap in a fake Keycloak. */
export function setKeycloakTransport(t: Partial<Transport> | null) {
  transport = { fetch: t?.fetch ?? ((i, init) => fetch(i, init)) };
  token = null;
}

export class KeycloakError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The low-level reason behind a failed fetch ("fetch failed" alone says nothing). */
export function networkCause(e: any): string {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timed out';
  return String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e);
}

/** The socket died before an answer: typically a pooled keep-alive connection Keycloak had already closed. */
const droppedSocket = (e: any) => /ECONNRESET|EPIPE|UND_ERR_SOCKET|UND_ERR_CLOSED|other side closed|socket hang up/i.test(`${e?.cause?.code ?? ''} ${e?.cause?.message ?? ''}`);

/** fetch with one retry on a dropped socket; anything else becomes a KeycloakError that names the cause. */
async function send(url: string, init: () => Promise<RequestInit>, what: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await transport.fetch(url, await init());
    } catch (e) {
      if (e instanceof KeycloakError) throw e;
      if (attempt === 1 && droppedSocket(e)) continue;
      throw new KeycloakError(503, `Keycloak ${what} failed: ${networkCause(e)}. Is it running? docker compose --profile test up -d`);
    }
  }
}

async function adminToken() {
  if (token && token.exp - Date.now() > 15_000) return token.value;
  const c = cfg();
  const resp = await send(
    `${c.keycloakBackchannelUrl}/realms/master/protocol/openid-connect/token`,
    async () => ({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: c.keycloakAdminUser, password: c.keycloakAdminPassword }),
      signal: AbortSignal.timeout(10_000),
    }),
    'admin sign-in',
  );
  if (!resp.ok) throw new KeycloakError(resp.status, `Keycloak admin sign-in failed (HTTP ${resp.status}). Check KEYCLOAK_ADMIN_PASSWORD in .env.`);
  const j = (await resp.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return token.value;
}

/** Calls /admin/realms/trustbench{path}. Returns parsed JSON, the new object's ID for 201, or null. */
export async function kc<T = any>(method: string, path: string, body?: unknown, opts: { quiet?: boolean } = {}): Promise<T> {
  const url = `${cfg().keycloakBackchannelUrl}/admin/realms/${KC_REALM}${path}`;
  const resp = await send(
    url,
    async () => ({
      method,
      headers: { authorization: `Bearer ${await adminToken()}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    }),
    `${method} ${path.split('?')[0]}`,
  );
  const text = resp.status === 204 ? '' : await resp.text();
  if (!resp.ok) {
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = j.errorMessage ?? j.error_description ?? j.error ?? msg;
    } catch {
      /* not JSON */
    }
    if (!opts.quiet) trace({ protocol: 'lifecycle', step: 'keycloak.admin', connection: 'keycloak', direction: 'out', level: 'error', summary: `${method} ${path.split('?')[0]} → ${resp.status} (${msg})` });
    throw new KeycloakError(resp.status, `Keycloak ${method} ${path.split('?')[0]}: ${msg}`);
  }
  if (!opts.quiet && method !== 'GET') trace({ protocol: 'lifecycle', step: 'keycloak.admin', connection: 'keycloak', direction: 'out', level: 'success', summary: `${method} ${path.split('?')[0]} → ${resp.status}`, payload: { method, url, request: body && typeof body === 'object' && 'credentials' in (body as any) ? { ...(body as any), credentials: '[redacted]' } : body } });
  if (resp.status === 201) return (resp.headers.get('location')?.split('/').pop() ?? null) as T;
  return (text ? JSON.parse(text) : null) as T;
}

// ---------------------------------------------------------------- helpers

export type KcUser = { id: string; username: string; enabled: boolean; firstName?: string; lastName?: string; email?: string; attributes?: Record<string, string[]> };
export type KcGroup = { id: string; name: string; path: string };
export type KcRole = { id: string; name: string; description?: string };

export async function findUser(username: string): Promise<KcUser | null> {
  const list = await kc<KcUser[]>('GET', `/users?username=${encodeURIComponent(username)}&exact=true`);
  return list.find((u) => u.username === username.toLowerCase()) ?? null;
}

export async function findGroup(name: string): Promise<KcGroup | null> {
  const list = await kc<KcGroup[]>('GET', `/groups?search=${encodeURIComponent(name)}&exact=true&briefRepresentation=true`);
  return list.find((g) => g.name === name) ?? null;
}

export async function ensureGroup(name: string): Promise<KcGroup> {
  const g = await findGroup(name);
  if (g) return g;
  await kc('POST', '/groups', { name });
  return (await findGroup(name))!;
}

export async function ensureRealmRole(name: string, description = ''): Promise<KcRole> {
  try {
    return await kc<KcRole>('GET', `/roles/${encodeURIComponent(name)}`, undefined, { quiet: true });
  } catch (e) {
    if (!(e instanceof KeycloakError) || e.status !== 404) throw e;
  }
  await kc('POST', '/roles', { name, description });
  return kc<KcRole>('GET', `/roles/${encodeURIComponent(name)}`);
}

/** Makes the group grant exactly `roles` out of the managed set (other realm roles on the group are left alone). */
export async function setGroupRoles(groupId: string, roles: string[], managed: string[]) {
  const current = await kc<KcRole[]>('GET', `/groups/${groupId}/role-mappings/realm`);
  const remove = current.filter((r) => managed.includes(r.name) && !roles.includes(r.name));
  const add: KcRole[] = [];
  for (const name of roles) if (!current.some((r) => r.name === name)) add.push(await ensureRealmRole(name));
  if (remove.length) await kc('DELETE', `/groups/${groupId}/role-mappings/realm`, remove);
  if (add.length) await kc('POST', `/groups/${groupId}/role-mappings/realm`, add);
  return { added: add.map((r) => r.name), removed: remove.map((r) => r.name) };
}

export const userGroups = (id: string) => kc<KcGroup[]>('GET', `/users/${id}/groups`, undefined, { quiet: true });
export const effectiveRealmRoles = async (id: string) => (await kc<KcRole[]>('GET', `/users/${id}/role-mappings/realm/composite`, undefined, { quiet: true })).map((r) => r.name);
export const userSessions = (id: string) => kc<any[]>('GET', `/users/${id}/sessions`, undefined, { quiet: true });

export async function isReachable() {
  try {
    await adminToken();
    return true;
  } catch {
    return false;
  }
}

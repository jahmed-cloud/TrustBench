// Microsoft Graph client for the Entra admin features.
// - retries on throttling (429/503/504) using Retry-After
// - optional replication retries: objects created a moment ago can return 404 for a few seconds
// - every call becomes a trace event (protocol "entra-admin") with secrets redacted, so the learner
//   sees exactly what the portal would have done
// - the guard functions make sure TrustBench only ever changes or deletes objects it created
import { redact, trace } from '../trace.ts';
import { getGraphToken } from './auth.ts';

export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';
export const LAB_TAG = 'trustbench';
export const TEST_USER_MARKER = 'TrustBench lab';
export const TEST_USER_PREFIX = 'tb-';

export class GraphError extends Error {
  status: number;
  code: string;
  requestId?: string;
  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export class GuardError extends Error {
  status = 403;
}

type Transport = {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  token: () => Promise<string>;
  /** Replication retry budget in ms (tests set this low). */
  replicationWaitMs: number;
};

const defaults = (): Transport => ({
  fetch: (input, init) => fetch(input, init),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  token: () => getGraphToken(),
  replicationWaitMs: 90_000,
});

let transport: Transport = defaults();

/** Tests swap in a fake Graph, a no-op sleep and a fixed token. */
export function setGraphTransport(t: Partial<Transport> | null) {
  transport = t ? { ...defaults(), ...t } : defaults();
}

/** Sleep through the transport, so tests do not wait. */
export const pause = (ms: number) => transport.sleep(ms);
/** The fetch used for Graph (tests route other Microsoft URLs, such as federation metadata, through the fake too). */
export const transportFetch = (): typeof fetch => transport.fetch;

export type GraphOptions = {
  headers?: Record<string, string>;
  /** Retry 404 / "does not exist" while a just-created object replicates. */
  waitForReplication?: boolean;
  /** Do not write a trace event (polling calls). */
  quiet?: boolean;
  /** Full URL instead of a v1.0 path (for example a /beta call). */
  absolute?: boolean;
};

function isReplicationMiss(status: number, code: string, message: string) {
  if (status === 404) return true;
  return status === 400 && /does not exist|not found|ResourceNotFound|Request_ResourceNotFound|Invalid object identifier/i.test(`${code} ${message}`);
}

/** Calls Microsoft Graph and returns the parsed JSON body (or null for 204). */
export async function graph<T = any>(method: string, path: string, body?: unknown, opts: GraphOptions = {}): Promise<T> {
  const url = opts.absolute ? path : `${GRAPH}${path}`;
  const started = Date.now();
  let attempt = 0;
  for (;;) {
    attempt++;
    const token = await transport.token();
    const resp = await transport.fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = resp.status === 204 ? '' : await resp.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    if (resp.ok) {
      if (!opts.quiet) traceCall(method, url, resp.status, body, json, attempt);
      return json as T;
    }
    const code = json?.error?.code ?? `HTTP ${resp.status}`;
    const message = json?.error?.message ?? (text.slice(0, 300) || resp.statusText);
    const requestId = resp.headers.get('request-id') ?? json?.error?.innerError?.['request-id'];
    if ([429, 503, 504].includes(resp.status) && attempt < 6) {
      const after = Number(resp.headers.get('retry-after'));
      await transport.sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 2000 * attempt);
      continue;
    }
    if (opts.waitForReplication && isReplicationMiss(resp.status, code, message) && Date.now() - started < transport.replicationWaitMs) {
      await transport.sleep(3000);
      continue;
    }
    traceCall(method, url, resp.status, body, json, attempt, `${code}: ${message}`);
    throw new GraphError(resp.status, code, message, requestId);
  }
}

function traceCall(method: string, url: string, status: number, body: unknown, response: unknown, attempts: number, error?: string) {
  const shortPath = url.replace(/^https:\/\/graph\.microsoft\.com\/v1\.0/, '').split('?')[0];
  trace({
    protocol: 'entra-admin',
    step: `graph.${method.toLowerCase()}`,
    direction: 'out',
    level: error ? 'error' : method === 'GET' ? 'info' : 'success',
    summary: `${method} ${shortPath} → ${status}${error ? ` (${error})` : ''}`,
    payload: { method, url, status, attempts, request: redact(body), response: redact(trimForTrace(response)) },
  });
}

/** Keeps trace payloads small: long arrays are cut, base64 blobs shortened. */
function trimForTrace(v: unknown, depth = 0): unknown {
  if (depth > 6) return '[…]';
  if (Array.isArray(v)) return v.length > 25 ? [...v.slice(0, 25).map((x) => trimForTrace(x, depth + 1)), `… ${v.length - 25} more`] : v.map((x) => trimForTrace(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'key' && typeof x === 'string' && x.length > 80 ? `${x.slice(0, 24)}…[${x.length} chars]` : trimForTrace(x, depth + 1)]));
  return v;
}

/** GET that follows @odata.nextLink (up to a limit). */
export async function graphList<T = any>(path: string, opts: GraphOptions & { max?: number } = {}): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = path;
  let absolute = false;
  while (next && out.length < (opts.max ?? 500)) {
    const page: any = await graph('GET', next, undefined, { ...opts, absolute });
    out.push(...(page?.value ?? []));
    next = page?.['@odata.nextLink'] ?? null;
    absolute = true;
  }
  return out;
}

export const eventual = { headers: { ConsistencyLevel: 'eventual' } };

// ---------------------------------------------------------------- guard

export function isLabTagged(obj: { tags?: string[] | null } | null | undefined) {
  return !!obj?.tags?.includes(LAB_TAG);
}

export function isLabTestUser(u: { userPrincipalName?: string | null; companyName?: string | null } | null | undefined) {
  return !!u && String(u.userPrincipalName ?? '').toLowerCase().startsWith(TEST_USER_PREFIX) && u.companyName === TEST_USER_MARKER;
}

/** Throws unless the application object carries the "trustbench" tag. */
export async function assertLabApp(objectId: string) {
  const app = await graph('GET', `/applications/${objectId}?$select=id,displayName,tags`, undefined, { quiet: true, waitForReplication: true });
  if (!isLabTagged(app)) throw new GuardError(`Refusing to change "${app?.displayName ?? objectId}": it is not tagged "${LAB_TAG}", so TrustBench did not create it.`);
  return app;
}

/** Throws unless the service principal carries the "trustbench" tag. */
export async function assertLabServicePrincipal(id: string) {
  const sp = await graph('GET', `/servicePrincipals/${id}?$select=id,appId,displayName,tags`, undefined, { quiet: true, waitForReplication: true });
  if (!isLabTagged(sp)) throw new GuardError(`Refusing to change enterprise app "${sp?.displayName ?? id}": it is not tagged "${LAB_TAG}".`);
  return sp;
}

/** Throws unless the user is a TrustBench test user (tb- prefix AND companyName marker). */
export async function assertLabUser(id: string) {
  const u = await graph('GET', `/users/${encodeURIComponent(id)}?$select=id,userPrincipalName,companyName,displayName`, undefined, { quiet: true, waitForReplication: true });
  if (!isLabTestUser(u)) throw new GuardError(`Refusing to change user "${u?.userPrincipalName ?? id}": it is not a TrustBench test user.`);
  return u;
}

/** Explains common Graph errors in lab language. */
export function explainGraphError(e: unknown): string {
  if (e instanceof GuardError) return e.message;
  if (!(e instanceof GraphError)) return (e as Error)?.message ?? String(e);
  const m = e.message;
  if (e.status === 401) return `Graph rejected the admin token (${e.code}). Sign in as the admin again.`;
  if (e.status === 403 || /Authorization_RequestDenied|Insufficient privileges/i.test(`${e.code} ${m}`))
    return `Insufficient privileges for this step: ${m}. Check the Preflight card: your directory role or the granted Graph permissions do not allow it.`;
  if (/identifierUris|same value/i.test(m)) return `${m} An app (possibly a deleted one in the 30-day recycle bin) already uses this identifier. Reset everything with "permanently delete" ticked, or restore/delete it under App registrations → Deleted applications.`;
  return `${e.code}: ${m}`;
}

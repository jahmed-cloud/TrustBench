// SPNEGO-protected "intranet" web service for the Kerberos lab.
// It answers 401 + "WWW-Authenticate: Negotiate", accepts Kerberos tickets with its keytab,
// and then applies role-based access using the principal -> role map managed in the lab console.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { decodeNegotiateToken } from './spnego.ts';

const require = createRequire(import.meta.url);
const kerberos = require('kerberos') as typeof import('kerberos');

const PORT = 8088;
const SERVICE = process.env.KRB_SERVICE ?? 'HTTP@krb-app.lab.local';
const TOKEN = process.env.INTERNAL_TOKEN ?? '';
const SERVER = process.env.SERVER_INTERNAL_URL ?? 'http://server:3000';

type Policy = { principalRoles: Record<string, string[]>; resources: Array<{ id: string; name: string; anyOf: string[] }> };
let policyCache: { at: number; policy: Policy } | null = null;

async function getPolicy(): Promise<Policy> {
  if (policyCache && Date.now() - policyCache.at < 3000) return policyCache.policy;
  try {
    const r = await fetch(`${SERVER}/internal/kerberos/policy`, { headers: { 'x-internal-token': TOKEN } });
    const policy = (await r.json()) as Policy;
    policyCache = { at: Date.now(), policy };
    return policy;
  } catch {
    return { principalRoles: {}, resources: [] };
  }
}

async function trace(step: string, level: string, summary: string, payload: unknown) {
  try {
    await fetch(`${SERVER}/internal/trace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': TOKEN },
      body: JSON.stringify({ protocol: 'kerberos', connection: 'krb-app', step, direction: 'in', level, summary, payload }),
    });
  } catch {
    /* ignore */
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body, null, 2) + '\n');
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'krb-app.lab.local'}`);
  const path = url.pathname === '/' ? '/whoami' : url.pathname;
  if (path === '/healthz') return send(res, 200, { ok: true });
  const host = req.headers.host ?? '';
  const auth = req.headers.authorization ?? '';

  if (!auth.startsWith('Negotiate ')) {
    await trace('service.challenge', 'info', `401 Negotiate challenge for ${host}${path}`, { host, path, authorizationHeader: auth ? auth.split(' ')[0] : null });
    return send(
      res,
      401,
      {
        error: 'authentication_required',
        explanation:
          'The service replied 401 with "WWW-Authenticate: Negotiate". A Kerberos-capable client now asks the KDC for a service ticket for HTTP/<host> and retries with "Authorization: Negotiate <token>".',
      },
      { 'www-authenticate': 'Negotiate' },
    );
  }

  const clientToken = auth.slice('Negotiate '.length).trim();
  const decoded = decodeNegotiateToken(clientToken);
  let principal: string;
  let responseToken = '';
  try {
    const ctx = await kerberos.initializeServer(SERVICE);
    await ctx.step(clientToken);
    principal = ctx.username;
    responseToken = ctx.response ?? '';
  } catch (e: any) {
    const message = String(e?.message ?? e);
    await trace('service.reject', 'error', `Ticket rejected: ${message}`, { host, path, decodedToken: decoded, error: message });
    return send(res, 401, { error: 'kerberos_validation_failed', message, decodedToken: decoded }, { 'www-authenticate': 'Negotiate' });
  }

  const policy = await getPolicy();
  const roles = policy.principalRoles[principal] ?? [];
  const resourceId = path.replace(/^\//, '');
  const resource = policy.resources.find((r) => r.id === resourceId);
  const headers: Record<string, string> = responseToken ? { 'www-authenticate': `Negotiate ${responseToken}` } : {};

  void fetch(`${SERVER}/internal/kerberos/identity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': TOKEN },
    body: JSON.stringify({ principal, roles }),
  }).catch(() => undefined);

  if (resource) {
    const allowed = resource.anyOf.some((r) => roles.includes(r));
    const decision = {
      resource: resource.id,
      requiredAnyOf: resource.anyOf,
      principalRoles: roles,
      allowed,
      reason: allowed
        ? `${principal} holds ${roles.filter((r) => resource.anyOf.includes(r)).join(', ')}`
        : `${principal} has ${roles.length ? roles.join(', ') : 'no roles'}; needs one of ${resource.anyOf.join(', ')}`,
    };
    await trace('service.authorize', allowed ? 'success' : 'warn', `${allowed ? 'ALLOW' : 'DENY'} ${principal} → /${resource.id}`, { decision, decodedToken: decoded });
    return send(res, allowed ? 200 : 403, { authenticated: true, principal, decision, spn: decoded }, headers);
  }

  await trace('service.accept', 'success', `Authenticated ${principal} via ${decoded.format ?? 'Negotiate'}`, { host, path, principal, roles, decodedToken: decoded });
  return send(res, 200, { authenticated: true, principal, roles, servicePrincipal: SERVICE.replace('@', '/'), host, decodedToken: decoded }, headers);
}

createServer((req, res) => {
  handle(req, res).catch((e) => send(res, 500, { error: String(e) }));
}).listen(PORT, () => console.log(`krb-app (SPNEGO) listening on :${PORT} as ${SERVICE}`));

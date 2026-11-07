// "Lab API": a protected resource server used by the OAuth 2.0 and RBAC labs.
// - validates access tokens (signature via JWKS, issuer, audience, lifetime)
// - authorizes with delegated scopes (scp) or application roles (roles)
// - demonstrates the on-behalf-of (OBO) flow to Microsoft Graph
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';

const PORT = 4000;
const TOKEN = process.env.INTERNAL_TOKEN ?? '';
const SERVER = process.env.SERVER_INTERNAL_URL ?? 'http://server:3000';

type Trusted = {
  connection: string;
  provider: string;
  issuers: string[];
  jwksUri: string;
  audiences: string[];
  obo?: { tokenEndpoint: string; clientId: string; clientSecret: string; graphScope: string };
};

let cfgCache: { at: number; trusted: Trusted[] } | null = null;
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function trustedIssuers(): Promise<Trusted[]> {
  if (cfgCache && Date.now() - cfgCache.at < 5000) return cfgCache.trusted;
  const r = await fetch(`${SERVER}/internal/lab-api-config`, { headers: { 'x-internal-token': TOKEN } });
  const body = (await r.json()) as { trusted: Trusted[] };
  cfgCache = { at: Date.now(), trusted: body.trusted };
  return body.trusted;
}

async function trace(connection: string, step: string, level: string, summary: string, payload: unknown) {
  try {
    await fetch(`${SERVER}/internal/trace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': TOKEN },
      body: JSON.stringify({ protocol: 'oauth2', connection, step, direction: 'in', level, summary, payload }),
    });
  } catch {
    /* ignore */
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body, null, 2));
}

const GRAPH_AUDIENCES = ['00000003-0000-0000-c000-000000000000', 'https://graph.microsoft.com'];

type AuthResult =
  | { ok: true; claims: JWTPayload & Record<string, any>; trusted: Trusted; token: string }
  | { ok: false; status: number; error: string; explanation: string; connection: string; claims?: Record<string, unknown> };

async function authenticate(req: IncomingMessage): Promise<AuthResult> {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'invalid_request', explanation: 'No "Authorization: Bearer <access_token>" header was sent.', connection: 'lab-api' };
  }
  const token = header.slice(7).trim();
  let unverified: Record<string, any>;
  try {
    decodeProtectedHeader(token);
    unverified = decodeJwt(token) as Record<string, any>;
  } catch {
    return { ok: false, status: 401, error: 'invalid_token', explanation: 'The bearer value is not a JWT. (Opaque tokens would need token introspection.)', connection: 'lab-api' };
  }
  const aud = ([] as string[]).concat(unverified.aud ?? []);
  if (aud.some((a) => GRAPH_AUDIENCES.includes(a))) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      explanation: 'This is a Microsoft Graph access token (aud = Graph). An API must only accept tokens issued for ITS OWN audience. Request a token for the lab API scope instead.',
      connection: 'lab-api',
      claims: unverified,
    };
  }
  const trusted = (await trustedIssuers()).find((t) => t.issuers.includes(unverified.iss));
  if (!trusted) {
    return { ok: false, status: 401, error: 'invalid_token', explanation: `Issuer "${unverified.iss}" is not trusted by this API. Configure the lab API section of an OIDC connection.`, connection: 'lab-api', claims: unverified };
  }
  let jwks = jwksCache.get(trusted.jwksUri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(trusted.jwksUri));
    jwksCache.set(trusted.jwksUri, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: trusted.issuers, audience: trusted.audiences, clockTolerance: 60 });
    return { ok: true, claims: payload as any, trusted, token };
  } catch (e: any) {
    return {
      ok: false,
      status: 401,
      error: 'invalid_token',
      explanation: `Token validation failed (${e.code ?? 'error'}): ${e.message}. Expected audience: ${trusted.audiences.join(' or ')}; token aud: ${aud.join(', ')}.`,
      connection: trusted.connection,
      claims: unverified,
    };
  }
}

function scopesOf(claims: Record<string, any>): string[] {
  const raw = claims.scp ?? claims.scope ?? '';
  return String(raw).split(' ').filter(Boolean);
}

function authorize(claims: Record<string, any>, needScope: string, needAppRole: string) {
  const scp = scopesOf(claims);
  const roles: string[] = Array.isArray(claims.roles) ? claims.roles : [];
  const appOnly = claims.idtyp === 'app' || (scp.length === 0 && roles.length > 0);
  const allowed = appOnly ? roles.includes(needAppRole) : scp.includes(needScope);
  return {
    allowed,
    tokenType: appOnly ? 'app-only (client credentials)' : 'delegated (user + app)',
    checked: appOnly ? 'roles' : 'scp',
    required: appOnly ? needAppRole : needScope,
    present: { scp, roles },
    caller: { name: claims.name, preferred_username: claims.preferred_username, oid: claims.oid, sub: claims.sub, appid: claims.appid ?? claims.azp },
    explanation: appOnly
      ? `App-only tokens carry application permissions in "roles". This endpoint needs the app role "${needAppRole}".`
      : `Delegated tokens carry the consented scopes in "scp". This endpoint needs the scope "${needScope}".`,
  };
}

async function onBehalfOf(trusted: Trusted, userToken: string) {
  if (!trusted.obo) throw new Error('OBO is not configured for this connection (needs the API app client ID + secret).');
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    client_id: trusted.obo.clientId,
    client_secret: trusted.obo.clientSecret,
    assertion: userToken,
    scope: trusted.obo.graphScope,
    requested_token_use: 'on_behalf_of',
  });
  const r = await fetch(trusted.obo.tokenEndpoint, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const json = (await r.json()) as Record<string, any>;
  if (!r.ok) return { ok: false as const, tokenResponse: json };
  const me = await fetch('https://graph.microsoft.com/v1.0/me', { headers: { authorization: `Bearer ${json.access_token}` } });
  return { ok: true as const, oboTokenClaims: decodeJwt(json.access_token), graphStatus: me.status, graphMe: await me.json().catch(() => null) };
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://lab-api');
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /healthz') return send(res, 200, { ok: true });
  if (route === 'GET /' || route === 'GET /public') {
    return send(res, 200, {
      name: 'TrustBench protected API',
      endpoints: {
        'GET /public': 'no token needed',
        'GET /data': 'delegated scope Lab.Read OR app role Lab.Read.All',
        'POST /data': 'delegated scope Lab.Write OR app role Lab.Write.All',
        'GET /obo/me': 'delegated scope Lab.Read, then on-behalf-of exchange to Microsoft Graph /me',
      },
    });
  }
  const routes: Record<string, [string, string]> = {
    'GET /data': ['Lab.Read', 'Lab.Read.All'],
    'POST /data': ['Lab.Write', 'Lab.Write.All'],
    'GET /obo/me': ['Lab.Read', '__none__'],
  };
  const need = routes[route];
  if (!need) return send(res, 404, { error: 'not_found' });

  const auth = await authenticate(req);
  if (!auth.ok) {
    await trace(auth.connection, 'api.reject', 'error', `401 ${route}: ${auth.explanation}`, auth);
    return send(res, auth.status, auth, { 'www-authenticate': `Bearer error="${auth.error}", error_description="${auth.explanation.replace(/"/g, "'").slice(0, 200)}"` });
  }
  const decision = authorize(auth.claims, need[0], need[1]);
  if (!decision.allowed) {
    await trace(auth.trusted.connection, 'api.forbidden', 'warn', `403 ${route}: missing ${decision.checked}=${decision.required}`, { decision });
    return send(res, 403, { error: 'insufficient_scope', decision }, { 'www-authenticate': `Bearer error="insufficient_scope", scope="${decision.required}"` });
  }

  if (route === 'GET /obo/me') {
    try {
      const result = await onBehalfOf(auth.trusted, auth.token);
      await trace(auth.trusted.connection, 'api.obo', result.ok ? 'success' : 'error', result.ok ? 'OBO exchange succeeded; called Graph /me' : 'OBO exchange failed', result);
      return send(res, result.ok ? 200 : 502, { decision, obo: result });
    } catch (e: any) {
      return send(res, 501, { decision, error: e.message });
    }
  }
  await trace(auth.trusted.connection, 'api.allow', 'success', `200 ${route} (${decision.checked}=${decision.required})`, { decision });
  return send(res, 200, {
    decision,
    data: route.startsWith('POST') ? { written: true, at: new Date().toISOString() } : { items: ['alpha', 'bravo', 'charlie'], servedAt: new Date().toISOString() },
  });
}

createServer((req, res) => {
  handle(req, res).catch((e) => send(res, 500, { error: String(e?.message ?? e) }));
}).listen(PORT, () => console.log(`lab-api listening on :${PORT}`));

// Sign-in debugger: paste whatever you have (trace event, AADSTS error, JWT, SAML message, authorize or callback
// URL, Kerberos error) and get a checklist with a fix and a link for each finding. With an Entra admin connected,
// it can also read the matching Entra sign-in log entry.
import express, { Router, type Request, type Response } from 'express';
import { cfg } from './config.ts';
import { listConnections, resolveSaml, type Connection } from './connections.ts';
import { lookupAadsts } from './dictionaries/aadsts.ts';
import { lookupKrb } from './dictionaries/krb.ts';
import { getProvider } from './providers/index.ts';
import type { OidcConnConfig, SamlConnConfig } from './providers/types.ts';
import { decodeSamlMessage, diagnoseResponse, inspectSamlXml } from './saml/inspect.ts';
import { buildSaml, explainSamlError, spUrls } from './saml/sp.ts';
import { inspectJwt } from './tools/jwt.ts';
import { listTrace, type TraceEvent } from './trace.ts';
import { adminStatus, hasScope } from './entra-admin/auth.ts';
import { explainGraphError, graph } from './entra-admin/graph.ts';
import { labObjects } from './entra-admin/setup.ts';

export type Finding = { id: string; label: string; status: 'pass' | 'fail' | 'warn' | 'info'; detail: string; fix?: string; link?: { label: string; to: string } };
export type Analysis = { kind: string; summary: string; findings: Finding[]; decoded?: unknown; correlationId?: string; connection?: string };

const LINKS: Record<string, { label: string; to: string }> = {
  AADSTS50011: { label: 'Redirect URI / Reply URL (Entra admin → Settings)', to: '/entra?tab=settings' },
  AADSTS500113: { label: 'Redirect URIs (Entra admin → Settings)', to: '/entra?tab=settings' },
  AADSTS50105: { label: 'Assignments (Entra admin → Users & roles)', to: '/entra?tab=roles' },
  AADSTS7000215: { label: 'Rotate the client secret (Entra admin → Settings)', to: '/entra?tab=settings' },
  AADSTS7000222: { label: 'Rotate the client secret (Entra admin → Settings)', to: '/entra?tab=settings' },
  AADSTS700016: { label: 'App IDs and SAML identifier (Entra admin)', to: '/entra?tab=settings' },
  AADSTS7000218: { label: 'Allow public client flows (Entra admin → Settings)', to: '/entra?tab=settings' },
  AADSTS65001: { label: 'Admin consent (Entra admin → Set up → Repair)', to: '/entra?tab=setup' },
  AADSTS50057: { label: 'Account disabled (Roles & lifecycle → JML)', to: '/lifecycle?tab=jml' },
  AADSTS50058: { label: 'Silent sign-in (OIDC test page)', to: '/test/oidc' },
  AADSTS90014: { label: 'Connection settings', to: '/connections' },
  AADSTS50020: { label: 'Connection tenant', to: '/connections' },
  AADSTS7000112: { label: 'Enabled for users to sign in (Entra admin → Settings)', to: '/entra?tab=settings' },
};

/** Common messages from openid-client, express-session and the lab, in plain language. */
const OIDC_ERRORS: Array<{ re: RegExp; label: string; detail: string; fix: string; link?: { label: string; to: string } }> = [
  { re: /state mismatch|unexpected .?state|no .*sign-in in progress|session cookie did not come back/i, label: 'State or session cookie lost', detail: 'The callback arrived without the session that started the sign-in, so state/nonce/PKCE could not be checked.', fix: 'Sign in again from the same browser tab. The session cookie needs SameSite=None; Secure for form_post and must be on https://localhost:8443 (not 127.0.0.1). Private windows that block third-party cookies can also drop it.' },
  { re: /nonce mismatch|unexpected .?nonce/i, label: 'Nonce mismatch', detail: 'The ID token was issued for another sign-in (replayed or a second tab).', fix: 'Start a fresh sign-in; do not reuse callback URLs.' },
  { re: /insufficient_claims|claims challenge|Continuous access evaluation resulted in challenge/i, label: 'Claims challenge (CAE or authentication context)', detail: 'The API refused a token that has not expired: Continuous Access Evaluation saw a critical event (user disabled, password reset, sessions revoked, high user risk) or a location change, or the API needs a step-up (acrs). The 401 carries WWW-Authenticate: Bearer … error="insufficient_claims", claims="<base64>".', fix: 'Drop the cached token, decode the base64 claims and sign in again with them in the claims parameter. Clients only get CAE challenges from Graph when they send the cp1 client capability.', link: { label: 'OpenID Connect → CAE drill', to: '/test/oidc' } },
  { re: /invalid_grant/i, label: 'invalid_grant at the token endpoint', detail: 'The code was already used or expired (10 min), the redirect_uri differs from the authorize request, or the PKCE code_verifier does not match.', fix: 'Do not refresh the callback page; check that the redirect URI is identical in both requests.' },
  { re: /invalid_client/i, label: 'invalid_client', detail: 'Client authentication failed: wrong or expired secret, or a certificate the app does not know.', fix: 'Rotate the secret or re-upload the certificate.', link: LINKS.AADSTS7000215 },
  { re: /unexpected .?iss|issuer mismatch|unexpected "iss"/i, label: 'Issuer mismatch', detail: 'The token issuer is not the one in the discovery document: wrong tenant, v1 vs v2 endpoint, or Keycloak hostname mismatch (localhost vs keycloak).', fix: 'Check the tenant ID on the connection. For Keycloak, the browser URL must be http://localhost:8180.' },
  { re: /jwt expired|"exp" claim|iat.*future|clock|skew/i, label: 'Clock skew or expired token', detail: 'Token time checks failed.', fix: 'Sync the host clock (w32tm /resync on Windows) and restart Docker Desktop.' },
  { re: /consent_required|interaction_required/i, label: 'User interaction required', detail: 'prompt=none or a silent refresh needed consent, MFA or a password.', fix: 'Retry without prompt=none, or grant admin consent.', link: LINKS.AADSTS65001 },
  { re: /login_required/i, label: 'No IdP session', detail: 'prompt=none was used but the user has no session at the IdP.', fix: 'Sign in interactively first.', link: LINKS.AADSTS50058 },
  { re: /access_denied/i, label: 'access_denied', detail: 'The user cancelled, or the IdP refused (not assigned, consent declined).', fix: 'Check assignments and consent.', link: LINKS.AADSTS50105 },
];

// ---------------------------------------------------------------- input detection

const JWT_RE = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;

export function detectKind(input: string): 'event' | 'jwt' | 'saml' | 'url' | 'aadsts' | 'kerberos' | 'text' {
  const v = input.trim();
  if (/^(#|event[: ]?)?\d{1,9}$/i.test(v)) return 'event';
  if (JWT_RE.test(v)) return 'jwt';
  if (/SAMLRequest=|SAMLResponse=/.test(v) || /^<(\?xml|samlp?:|saml2p?:)/i.test(v) || /^PD94|^PHNhbWxw|^PHNhbWwy|^PHNhbWw6/.test(v)) return 'saml';
  if (/^(https?:\/\/|\/(oidc|saml)\/)/i.test(v)) return 'url';
  if (/AADSTS\d+/.test(v)) return 'aadsts';
  if (/KRB5?_?(KDC_)?ERR|KDC_ERR|KRB_AP_ERR|kinit:/i.test(v)) return 'kerberos';
  return 'text';
}

// ---------------------------------------------------------------- analyzers

function correlationOf(text: string) {
  return text.match(/Correlation ID:\s*([0-9a-f-]{36})/i)?.[1] ?? text.match(/correlation_id[=":\s]+([0-9a-f-]{36})/i)?.[1];
}

function textFindings(text: string): Finding[] {
  const out: Finding[] = [];
  const aad = lookupAadsts(text);
  if (aad) out.push({ id: aad.code, label: `${aad.code}: ${aad.title}`, status: 'fail', detail: aad.cause, fix: aad.fix, link: LINKS[aad.code] });
  for (const e of OIDC_ERRORS) if (e.re.test(text)) out.push({ id: e.label, label: e.label, status: 'fail', detail: e.detail, fix: e.fix, link: e.link });
  for (const k of lookupKrb(text)) out.push({ id: k.code, label: `${k.code}: ${k.title}`, status: 'fail', detail: k.cause, fix: k.fix, link: { label: 'Kerberos lab', to: '/kerberos' } });
  const saml = explainSamlError(text);
  if (saml && /saml|assertion|audience|inresponseto|subjectconfirmation|signature/i.test(text)) out.push({ id: 'saml', label: 'SAML validation', status: 'fail', detail: saml, link: { label: 'SAML test page', to: '/test/saml' } });
  return out;
}

const oidcConns = () => listConnections().filter((c) => c.protocol === 'oidc') as Connection<OidcConnConfig>[];
const samlConns = () => listConnections().filter((c) => c.protocol === 'saml') as Connection<SamlConnConfig>[];

async function analyzeJwt(token: string): Promise<Analysis> {
  const f: Finding[] = [];
  const insp = await inspectJwt(token, { validate: false });
  const c = insp.claims as Record<string, any>;
  const h = insp.header as Record<string, any>;
  const iss = String(c.iss ?? '');
  const aud = ([] as string[]).concat(c.aud ?? []).map(String);
  const now = Math.floor(Date.now() / 1000);
  const isGraph = !!h.nonce || aud.some((a) => a === '00000003-0000-0000-c000-000000000000' || a.startsWith('https://graph.microsoft.com'));
  const kind = isGraph ? 'Microsoft Graph access token' : c.nonce && !c.scp && !c.roles?.length ? 'ID token' : c.scp ? 'delegated access token' : c.idtyp === 'app' || (c.roles && !c.scp && !c.nonce) ? 'app-only access token' : 'token';

  if (h.alg === 'none') f.push({ id: 'alg', label: 'Algorithm', status: 'fail', detail: 'alg=none: the token is unsigned.', fix: 'Never accept unsigned tokens.' });
  else f.push({ id: 'alg', label: 'Algorithm', status: 'pass', detail: `${h.alg}${h.kid ? `, kid ${h.kid}` : ''}` });

  // Which connection issued it?
  let match: Connection<OidcConnConfig> | undefined;
  for (const conn of oidcConns()) {
    const p = getProvider(conn.provider);
    const issuers = [p.oidc.issuer(conn.config), ...(p.oidc.labApi(conn.config)?.issuers ?? [])];
    if (issuers.includes(iss)) match = conn;
  }
  const tenantOf = (s: string) => s.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)?.[1];
  if (match) f.push({ id: 'iss', label: 'Issuer', status: 'pass', detail: `${iss} = connection "${match.slug}"${iss.includes('sts.windows.net') ? ' (v1.0 token: the API asks for requestedAccessTokenVersion 1)' : ''}` });
  else {
    const t = tenantOf(iss);
    const sameTenant = t && oidcConns().find((x) => x.config.tenantId === t);
    f.push({
      id: 'iss',
      label: 'Issuer',
      status: sameTenant ? 'warn' : 'fail',
      detail: sameTenant ? `${iss}: right tenant, other endpoint version than the connection expects.` : `${iss} matches no TrustBench connection.`,
      fix: sameTenant ? 'Validate both v1 (sts.windows.net) and v2 issuers, or set requestedAccessTokenVersion on the API app.' : 'Wrong tenant or IdP. Check the tenant ID / realm on the connection.',
      link: { label: 'Connections', to: '/connections' },
    });
  }

  // Audience
  if (isGraph) f.push({ id: 'aud', label: 'Audience', status: 'warn', detail: `Graph token (aud ${aud.join(', ')}). Only Microsoft Graph can validate it; your API must reject it.`, fix: 'Request a token for your API scope (api://…/Lab.Read), not for Graph.' });
  else if (match) {
    const api = getProvider(match.provider).oidc.labApi(match.config);
    const okAud = [match.config.clientId, ...(api?.audiences ?? [])].filter(Boolean) as string[];
    const hit = aud.some((a) => okAud.includes(a));
    f.push({ id: 'aud', label: 'Audience', status: hit ? 'pass' : 'fail', detail: `aud ${aud.join(', ') || '(none)'}${hit ? '' : `; expected one of ${okAud.join(', ')}`}`, fix: hit ? undefined : kind === 'ID token' ? 'The ID token belongs to another client ID.' : 'The token was requested for another resource. Check the scope.' });
  } else f.push({ id: 'aud', label: 'Audience', status: 'info', detail: aud.join(', ') || '(none)' });

  // Times
  if (typeof c.exp === 'number') f.push({ id: 'exp', label: 'Expiry', status: c.exp > now ? 'pass' : 'fail', detail: c.exp > now ? `valid for ${Math.round((c.exp - now) / 60)} more min` : `expired ${Math.round((now - c.exp) / 60)} min ago`, fix: c.exp > now ? undefined : 'Get a new token (refresh token grant or sign in again).' });
  if (typeof c.nbf === 'number' && c.nbf > now + 60) f.push({ id: 'nbf', label: 'Not before', status: 'fail', detail: `nbf is ${c.nbf - now}s in the future`, fix: 'Clock skew: sync the host clock.' });
  if (typeof c.iat === 'number' && c.iat > now + 120) f.push({ id: 'iat', label: 'Issued at', status: 'warn', detail: `iat is ${c.iat - now}s in the future: this machine's clock is behind the IdP.`, fix: 'Sync the host clock.' });

  // Content
  f.push({ id: 'kind', label: 'Token type', status: 'info', detail: kind });
  if (kind === 'ID token' && match?.provider === 'entra') {
    f.push({ id: 'roles', label: 'roles claim', status: Array.isArray(c.roles) && c.roles.length ? 'pass' : 'warn', detail: Array.isArray(c.roles) && c.roles.length ? c.roles.join(', ') : 'No roles: the user has no app role assignment on this app (or only Default access).', fix: Array.isArray(c.roles) && c.roles.length ? undefined : 'Assign an app role, then sign in again with prompt=login.', link: Array.isArray(c.roles) && c.roles.length ? undefined : LINKS.AADSTS50105 });
  }
  if (c._claim_names?.groups || c.hasgroups) f.push({ id: 'overage', label: 'Groups overage', status: 'warn', detail: 'Too many groups for the token: groups were replaced by a link to Graph.', fix: 'Use app roles, or "Groups assigned to the application", or call Graph /me/memberOf.' });
  if (c.scp) f.push({ id: 'scp', label: 'Delegated scopes', status: 'info', detail: String(c.scp) });

  // Signature
  if (!isGraph && h.alg !== 'none') {
    const api = match ? getProvider(match.provider).oidc.labApi(match.config) : null;
    const jwksUri = api?.jwksUri ?? (match?.provider === 'keycloak' ? `${(match.config as any).backchannelOrigin || (match.config as any).baseUrl}/realms/${(match.config as any).realm}/protocol/openid-connect/certs` : undefined);
    try {
      const v = await Promise.race([inspectJwt(token, { validate: true, jwksUri }), new Promise<never>((_r, rej) => setTimeout(() => rej(new Error('timed out')), 8000))]);
      f.push({ id: 'sig', label: 'Signature', status: v.validation?.valid ? 'pass' : 'fail', detail: v.validation?.valid ? `verified with ${v.validation.jwksUri}` : (v.validation?.error ?? 'not verified'), fix: v.validation?.valid ? undefined : 'Signing key not found: token from another tenant/realm, or keys rotated (refresh the JWKS cache).' });
    } catch (e: any) {
      f.push({ id: 'sig', label: 'Signature', status: 'warn', detail: `Could not check: ${e.message}` });
    }
  }
  return { kind: 'jwt', summary: `${kind}${match ? ` from ${match.slug}` : ''}`, findings: f, decoded: { header: h, claims: c }, connection: match?.slug };
}

function analyzeSaml(input: string): Analysis {
  const d = decodeSamlMessage(input);
  const insp = inspectSamlXml(d.xml) as any;
  const f: Finding[] = [{ id: 'binding', label: 'Message', status: 'info', detail: `${insp.type ?? 'SAML message'} via ${d.binding}` }];
  const isRequest = /AuthnRequest|LogoutRequest/.test(insp.type ?? d.xml.slice(0, 200));
  if (isRequest) {
    const issuer = insp.issuer as string | undefined;
    const conn = samlConns().find((c) => resolveSaml(c).spEntityId === issuer);
    f.push({ id: 'issuer', label: 'Issuer (SP Entity ID)', status: conn ? 'pass' : 'warn', detail: `${issuer ?? '(none)'}${conn ? ` = connection ${conn.slug}` : ''}`, fix: conn ? 'It must equal the Identifier (Entity ID) on the IdP side, or Entra answers AADSTS700016.' : 'No TrustBench SAML connection uses this Entity ID.', link: LINKS.AADSTS700016 });
    const acs = (insp.acsUrl as string | undefined) ?? d.xml.match(/AssertionConsumerServiceURL="([^"]+)"/)?.[1];
    if (conn && acs) f.push({ id: 'acs', label: 'ACS URL', status: acs === spUrls(conn.slug).acs ? 'pass' : 'fail', detail: `${acs}`, fix: 'Must be registered as a Reply URL on the IdP (AADSTS50011 otherwise).', link: LINKS.AADSTS50011 });
    return { kind: 'saml', summary: `${insp.type ?? 'SAML request'} from ${issuer ?? 'unknown SP'}`, findings: f, decoded: { xml: d.xml, relayState: d.relayState }, connection: conn?.slug };
  }
  const audience = insp.assertion?.conditions?.audiences?.[0] as string | undefined;
  const conn = samlConns().find((c) => resolveSaml(c).spEntityId === audience) ?? samlConns().find((c) => insp.destination && insp.destination === spUrls(c.slug).acs);
  if (conn) {
    try {
      const checks = diagnoseResponse(insp, buildSaml(conn).expectations);
      for (const ch of checks) f.push({ ...ch, fix: ch.status === 'fail' ? (explainSamlError(ch.label + ' ' + ch.detail) ?? undefined) : undefined });
    } catch (e: any) {
      f.push({ id: 'conn', label: `Connection ${conn.slug}`, status: 'warn', detail: e.message });
    }
  } else f.push({ id: 'conn', label: 'Connection', status: 'warn', detail: `No TrustBench SAML connection has the audience ${audience ?? '(none)'}; showing the decoded message only.` });
  if (insp.status?.message) f.push(...textFindings(insp.status.message));
  return { kind: 'saml', summary: `SAML Response${conn ? ` for ${conn.slug}` : ''}: ${insp.status?.code?.split(':').pop() ?? 'no status'}`, findings: f, decoded: { inspection: insp }, connection: conn?.slug };
}

function analyzeUrl(raw: string): Analysis {
  const u = new URL(raw, cfg().publicBaseUrl);
  const p = u.searchParams;
  const f: Finding[] = [];
  if (p.has('SAMLRequest') || p.has('SAMLResponse')) return analyzeSaml(raw);
  const err = p.get('error');
  if (err) {
    const desc = p.get('error_description') ?? '';
    f.push({ id: 'error', label: `error=${err}`, status: 'fail', detail: desc || '(no description)' });
    f.push(...textFindings(`${err} ${desc}`));
    return { kind: 'url', summary: `Error response: ${err}`, findings: f, correlationId: correlationOf(desc) };
  }
  if (p.has('client_id') || /\/authorize$/.test(u.pathname)) {
    const clientId = p.get('client_id') ?? '';
    const conn = oidcConns().find((c) => c.config.clientId === clientId);
    f.push({ id: 'client', label: 'client_id', status: conn ? 'pass' : 'warn', detail: `${clientId || '(missing)'}${conn ? ` = connection ${conn.slug}` : ''}`, fix: conn ? undefined : 'No connection uses this client ID: wrong app, or the connection still has old IDs (AADSTS700016).', link: conn ? undefined : LINKS.AADSTS700016 });
    const redirect = p.get('redirect_uri') ?? '';
    const expected = conn ? `${cfg().publicBaseUrl}/oidc/${conn.slug}/callback` : '';
    f.push({ id: 'redirect', label: 'redirect_uri', status: !redirect ? 'fail' : conn && redirect !== expected ? 'warn' : 'pass', detail: redirect || '(missing)', fix: 'It must match a redirect URI registered on the app exactly - scheme, host, port, path, no trailing slash (AADSTS50011).', link: LINKS.AADSTS50011 });
    const rt = p.get('response_type') ?? '';
    f.push({ id: 'rt', label: 'response_type', status: rt === 'code' ? 'pass' : rt.includes('token') ? 'warn' : 'fail', detail: rt || '(missing)', fix: rt === 'code' ? undefined : 'Use the authorization code flow (response_type=code) with PKCE; implicit is deprecated.' });
    const scope = p.get('scope') ?? '';
    f.push({ id: 'scope', label: 'scope', status: scope.split(' ').includes('openid') ? 'pass' : 'fail', detail: scope || '(missing)', fix: scope.includes('openid') ? undefined : 'Without openid there is no ID token (OAuth only).' });
    f.push({ id: 'pkce', label: 'PKCE', status: p.get('code_challenge_method') === 'S256' ? 'pass' : p.has('code_challenge') ? 'warn' : 'warn', detail: p.has('code_challenge') ? `code_challenge_method=${p.get('code_challenge_method') ?? 'plain'}` : 'No code_challenge.', fix: p.get('code_challenge_method') === 'S256' ? undefined : 'Send code_challenge with S256.' });
    f.push({ id: 'state', label: 'state / nonce', status: p.has('state') && p.has('nonce') ? 'pass' : 'warn', detail: `state ${p.has('state') ? 'present' : 'missing'}, nonce ${p.has('nonce') ? 'present' : 'missing'}` });
    if (p.get('prompt')) f.push({ id: 'prompt', label: 'prompt', status: 'info', detail: `${p.get('prompt')}${p.get('prompt') === 'none' ? ': silent; fails with login_required / AADSTS50058 without an IdP session' : ''}` });
    const tenant = u.pathname.split('/')[1];
    if (u.hostname === 'login.microsoftonline.com' && conn) f.push({ id: 'tenant', label: 'Tenant in the URL', status: tenant === (conn.config as any).tenantId ? 'pass' : ['common', 'organizations'].includes(tenant ?? '') ? 'warn' : 'fail', detail: tenant ?? '', fix: 'A single-tenant app must use its own tenant ID, not common (AADSTS50194).' });
    return { kind: 'url', summary: `Authorization request${conn ? ` for ${conn.slug}` : ''}`, findings: f, connection: conn?.slug };
  }
  if (p.has('code')) {
    f.push({ id: 'code', label: 'Authorization code received', status: 'pass', detail: 'The IdP part worked. Problems after this point are at the token endpoint: secret, redirect_uri, PKCE verifier, or the session cookie.' });
    f.push({ id: 'state', label: 'state', status: p.has('state') ? 'pass' : 'fail', detail: p.has('state') ? 'present' : 'missing' });
    if (p.has('session_state')) f.push({ id: 'session_state', label: 'session_state', status: 'info', detail: 'Entra/Keycloak session ID - used for session management and front-channel logout.' });
    return { kind: 'url', summary: 'Callback with an authorization code', findings: f };
  }
  return { kind: 'url', summary: 'URL without OIDC or SAML parameters', findings: textFindings(raw) };
}

function analyzeEvent(id: number): Analysis {
  const ev = listTrace({ limit: 5000 }).find((e) => e.id === id) as TraceEvent | undefined;
  if (!ev) throw Object.assign(new Error(`Trace event #${id} not found (the trace may have been reset).`), { status: 404 });
  const text = `${ev.summary} ${JSON.stringify(ev.payload ?? {})}`;
  const findings: Finding[] = [{ id: 'event', label: `#${ev.id} ${ev.step}`, status: ev.level === 'error' ? 'fail' : ev.level === 'warn' ? 'warn' : 'info', detail: ev.summary }];
  findings.push(...textFindings(text));
  const checks = (ev.payload as any)?.checks as Finding[] | undefined;
  if (Array.isArray(checks)) for (const c of checks.filter((x) => x.status === 'fail' || x.status === 'warn')) findings.push({ ...c, id: `check-${c.id}`, fix: explainSamlError(`${c.label} ${c.detail}`) });
  if (findings.length === 1 && ev.level !== 'error') findings.push({ id: 'ok', label: 'Nothing failed in this event', status: 'pass', detail: 'Pick the red event in the trace, or paste the error text.' });
  return { kind: 'event', summary: `${ev.protocol} · ${ev.connection ?? ''} · ${ev.step}`, findings, decoded: ev, correlationId: correlationOf(text), connection: ev.connection ?? undefined };
}

export async function analyze(input: string): Promise<Analysis> {
  const v = String(input ?? '').trim();
  if (!v) throw Object.assign(new Error('Paste something to analyze.'), { status: 400 });
  const kind = detectKind(v);
  switch (kind) {
    case 'event':
      return analyzeEvent(Number(v.replace(/\D/g, '')));
    case 'jwt':
      return analyzeJwt(v);
    case 'saml':
      return analyzeSaml(v);
    case 'url':
      return analyzeUrl(v);
    default: {
      const findings = textFindings(v);
      return { kind, summary: findings.length ? findings[0]!.label : 'No known error pattern', findings: findings.length ? findings : [{ id: 'unknown', label: 'No known error pattern', status: 'info', detail: 'Paste the full error page text (with the AADSTS code), the callback URL, a token, or pick a red trace event.' }], correlationId: correlationOf(v) };
    }
  }
}

/** Recent failed lab events, newest first, to pick from. */
export function recentFailures(limit = 15) {
  return listTrace({ limit: 400 })
    .filter((e) => e.level === 'error' || e.level === 'warn')
    .slice(-limit)
    .reverse()
    .map((e) => ({ id: e.id, ts: e.ts, protocol: e.protocol, connection: e.connection, step: e.step, summary: e.summary }));
}

/** Graph beta: the only version with authentication details, protocol and report-only results. */
const SIGNINS_BETA = 'https://graph.microsoft.com/beta/auditLogs/signIns';
/** Read-only Conditional Access permissions; without one, Graph leaves appliedConditionalAccessPolicies out. */
export const CA_READ_SCOPES = ['Policy.Read.ConditionalAccess', 'Policy.Read.All', 'Policy.ReadWrite.ConditionalAccess'];

export type SignInPolicy = { displayName: string; result: string; grantControls: string[]; sessionControls: string[]; authenticationStrength?: string; conditionsNotSatisfied?: string };
export type SignInAuthMethod = { method: string; detail?: string; succeeded?: boolean; result?: string };

/** Shapes one beta signIn for the debugger (exported for tests). */
export function mapSignIn(s: any) {
  const policies: any[] | null = Array.isArray(s.appliedConditionalAccessPolicies) ? s.appliedConditionalAccessPolicies : null;
  const details: any[] = s.authenticationDetails ?? [];
  return {
    id: s.id,
    createdDateTime: s.createdDateTime,
    userPrincipalName: s.userPrincipalName,
    appDisplayName: s.appDisplayName,
    appId: s.appId,
    resourceDisplayName: s.resourceDisplayName,
    correlationId: s.correlationId,
    ipAddress: s.ipAddress,
    clientAppUsed: s.clientAppUsed,
    errorCode: s.status?.errorCode,
    failureReason: s.status?.failureReason,
    additionalDetails: s.status?.additionalDetails,
    conditionalAccessStatus: s.conditionalAccessStatus,
    /** True when Graph left the per-policy list out (no Policy.Read.* permission or no CA reader role). */
    caHidden: policies === null,
    appliedConditionalAccessPolicies: (policies ?? [])
      .filter((p: any) => p.result !== 'notEnabled')
      .map((p: any): SignInPolicy => ({
        displayName: p.displayName,
        result: p.result,
        grantControls: p.enforcedGrantControls ?? [],
        sessionControls: p.enforcedSessionControls ?? [],
        authenticationStrength: p.authenticationStrength?.displayName ?? undefined,
        conditionsNotSatisfied: p.conditionsNotSatisfied && p.conditionsNotSatisfied !== 'none' ? p.conditionsNotSatisfied : undefined,
      })),
    authenticationRequirement: s.authenticationRequirement,
    authenticationProtocol: s.authenticationProtocol,
    originalTransferMethod: s.originalTransferMethod && s.originalTransferMethod !== 'none' ? s.originalTransferMethod : undefined,
    /** MFA came from the existing session (the token already had the claim): Graph lists it as "Previously satisfied". */
    previouslySatisfied: details.some((d: any) => d.authenticationMethod === 'Previously satisfied'),
    authMethods: details
      .filter((d: any) => d.authenticationMethod && d.authenticationMethod !== 'Previously satisfied')
      .map((d: any): SignInAuthMethod => ({ method: d.authenticationMethod, detail: d.authenticationMethodDetail || undefined, succeeded: d.succeeded, result: d.authenticationStepResultDetail || undefined })),
    authenticationContexts: (s.authenticationContextClassReferences ?? []).map((c: any): string => `${c.id} (${c.detail})`),
    sessionLifetime: (s.sessionLifetimePolicies ?? []).map((p: any): string => p.expirationRequirement).filter(Boolean),
    explanation: s.status?.errorCode ? lookupAadsts(`AADSTS${s.status.errorCode}`) : undefined,
  };
}

/** Entra sign-in log entries for the TrustBench apps (needs AuditLog.Read.All and Entra ID P1; per-policy CA results also need a read-only Policy permission). */
export async function entraSignIns(opts: { correlationId?: string; appId?: string; top?: number }) {
  if (!adminStatus().signedIn) throw Object.assign(new Error('Connect an Entra admin to read sign-in logs.'), { status: 401 });
  if (!hasScope('AuditLog.Read.All')) throw Object.assign(new Error('The admin token has no AuditLog.Read.All. Add it to the setup app and sign in again.'), { status: 403 });
  const filter = opts.correlationId ? `correlationId eq '${opts.correlationId.replace(/[^0-9a-f-]/gi, '')}'` : opts.appId ? `appId eq '${opts.appId.replace(/[^0-9a-f-]/gi, '')}'` : '';
  const url = `${SIGNINS_BETA}?${filter ? `$filter=${encodeURIComponent(filter)}&` : ''}$top=${opts.top ?? 15}&$orderby=createdDateTime desc`;
  // Without this header Graph returns report-only results as "unknownFutureValue".
  const r = await graph('GET', url, undefined, { quiet: true, absolute: true, headers: { Prefer: 'include-unknown-enum-members' } });
  const canReadCa = hasScope(...CA_READ_SCOPES);
  // Seen on a real tenant: without the permission Graph may send an empty list instead of leaving it out,
  // which looks like "no policy applied". Without the permission an empty list proves nothing.
  const rows: any[] = r?.value ?? [];
  const signIns = rows.map(mapSignIn).map((m) => ({ ...m, caHidden: m.caHidden || (!canReadCa && m.appliedConditionalAccessPolicies.length === 0) }));
  return { canReadCa, signIns };
}

// ---------------------------------------------------------------- routes


export function debuggerRouter() {
  const r = Router();
  r.use('/api/debug', express.json({ limit: '2mb' }));
  r.post('/api/debug/analyze', async (req: Request, res: Response) => {
    try {
      res.json(await analyze(String(req.body?.input ?? '')));
    } catch (e: any) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  });
  r.get('/api/debug/recent', (_req: Request, res: Response) => res.json(recentFailures()));
  r.get('/api/debug/signins', async (req: Request, res: Response) => {
    try {
      const o = labObjects();
      const appId = req.query.app === 'saml' ? o?.saml?.appId : req.query.app === 'web' ? o?.web?.appId : undefined;
      res.json(await entraSignIns({ correlationId: req.query.correlationId ? String(req.query.correlationId) : undefined, appId }));
    } catch (e: any) {
      res.status(e.status && e.status < 600 ? e.status : 502).json({ error: explainGraphError(e) });
    }
  });
  return r;
}

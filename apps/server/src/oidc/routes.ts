// OpenID Connect relying party: authorization code + PKCE sign-in, token inspection, refresh,
// RP-initiated logout, front-channel logout and Microsoft Graph calls.
import express, { Router, type Request, type Response } from 'express';
import * as client from 'openid-client';
import { cfg } from '../config.ts';
import { requireConnection, type Connection } from '../connections.ts';
import { getProvider } from '../providers/index.ts';
import type { OidcConnConfig } from '../providers/types.ts';
import { identityKey, normalizeOidc, putIdentity, removeIdentity, type Identity } from '../identity.ts';
import { trace } from '../trace.ts';
import { lookupAadsts } from '../dictionaries/aadsts.ts';
import { getDrills } from '../drills.ts';
import { safeDecodeJwt } from '../tools/jwt.ts';
import { describeOidcError, getOidcConfiguration } from './client.ts';
import { CP1, mergeClaims, parseClaimsChallenge } from './claims.ts';

const ui = (slug: string, extra = '') => `/test/oidc?conn=${encodeURIComponent(slug)}${extra}`;
const LOGIN_OPTIONS = ['prompt', 'login_hint', 'domain_hint', 'max_age', 'response_mode', 'scope', 'acr_values', 'claims', 'ui_locales'] as const;

export function tokenSummary(tokens: client.TokenEndpointResponse) {
  return {
    token_type: tokens.token_type,
    expires_in: tokens.expires_in,
    scope: tokens.scope,
    id_token: tokens.id_token,
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  };
}

function oidcConn(slug: string) {
  return requireConnection<OidcConnConfig>(slug, 'oidc');
}

function callbackUrl(slug: string) {
  return `${cfg().publicBaseUrl}/oidc/${slug}/callback`;
}

function errorEvent(slug: string, step: string, summary: string, payload: Record<string, unknown>) {
  const desc = String(payload.error_description ?? payload.message ?? '');
  const known = lookupAadsts(desc);
  return trace({ protocol: 'oidc', connection: slug, step, direction: 'in', level: 'error', summary: known ? `${summary} - ${known.code}: ${known.title}` : summary, payload: { ...payload, explanation: known } });
}

export function oidcRouter() {
  const r = Router();
  r.use(express.urlencoded({ extended: false }));

  // ---------------------------------------------------------------- login
  r.get('/oidc/:slug/login', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = oidcConn(slug);
    let config: client.Configuration;
    try {
      config = await getOidcConfiguration(conn);
    } catch (e: any) {
      const ev = errorEvent(slug, 'oidc.discovery', `Discovery failed: ${e.message}`, describeOidcError(e));
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    const drills = getDrills(slug);
    const q = req.query as Record<string, string>;
    const state = client.randomState();
    const nonce = client.randomNonce();
    const codeVerifier = drills.oidcSkipPkce ? undefined : client.randomPKCECodeVerifier();
    const redirectUri = drills.oidcWrongRedirectUri ? `${callbackUrl(slug)}-not-registered` : callbackUrl(slug);
    const params: Record<string, string> = {
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: q.scope || conn.config.scopes,
      state,
      nonce,
    };
    if (codeVerifier) {
      params.code_challenge = await client.calculatePKCECodeChallenge(codeVerifier);
      params.code_challenge_method = 'S256';
    }
    const mode = q.response_mode || conn.config.responseMode;
    if (mode && mode !== 'query') params.response_mode = mode;
    for (const k of LOGIN_OPTIONS) if (q[k] && k !== 'scope' && k !== 'response_mode') params[k] = String(q[k]);
    // cp1 = "this client can handle claims challenges". Entra then issues CAE access tokens (long-lived, revocable in near real time).
    if (q.cp1 === '1') {
      try {
        params.claims = mergeClaims(params.claims, CP1);
      } catch (e: any) {
        const ev = errorEvent(slug, 'oidc.authorize', `The claims parameter is not valid JSON: ${e.message}`, { claims: params.claims });
        return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
      }
    }
    // Entra refresh tokens can be redeemed for any consented API later. Other IdPs only narrow scopes on refresh,
    // so the API scope has to be part of the sign-in request for the OAuth 2.0 page to work.
    const wantApiScope = q.include_api_scope === '1' || (q.include_api_scope !== '0' && !getProvider(conn.provider).oidc.capabilities.refreshUpscope);
    if (wantApiScope && conn.config.apiScope && !String(params.scope).split(' ').includes(conn.config.apiScope)) params.scope = `${params.scope} ${conn.config.apiScope}`;

    const now = Date.now();
    const txs = Object.fromEntries(Object.entries(req.session.oidcTx ?? {}).filter(([, t]) => now - t.createdAt < 15 * 60_000));
    txs[state] = { slug, nonce, codeVerifier, maxAge: q.max_age ? Number(q.max_age) : undefined, createdAt: now, redirectUri, options: params };
    req.session.oidcTx = txs;

    const url = client.buildAuthorizationUrl(config, params);
    trace({
      protocol: 'oidc',
      connection: slug,
      correlationId: state,
      step: 'oidc.authorize',
      direction: 'out',
      summary: `Redirecting browser to the authorization endpoint (${url.host})`,
      payload: {
        url: url.toString(),
        endpoint: `${url.origin}${url.pathname}`,
        parameters: Object.fromEntries(url.searchParams),
        explain: {
          code_challenge: 'PKCE: hash of a secret code_verifier kept in your session; proves the same client redeems the code.',
          state: 'CSRF protection - must come back unchanged.',
          nonce: 'Echoed inside the ID token - prevents token replay.',
        },
        drills,
      },
    });
    req.session.save(() => res.redirect(url.toString()));
  });

  // ---------------------------------------------------------------- callback
  const callback = async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = oidcConn(slug);
    const params = { ...(req.query as Record<string, string>), ...(req.method === 'POST' ? (req.body as Record<string, string>) : {}) };
    const state = params.state;
    if (params.error) {
      const ev = errorEvent(slug, 'oidc.callback', `IdP returned error "${params.error}"`, { ...params, hint: 'The IdP refused before issuing a code. Read error_description.' });
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    const tx = state ? req.session.oidcTx?.[state] : undefined;
    if (!tx) {
      const ev = errorEvent(slug, 'oidc.callback', 'No matching sign-in transaction (state) in the session', {
        state,
        cookiePresent: Boolean(req.headers.cookie?.includes('trustbench_sid')),
        hint: 'The session cookie did not come back or the state was already used. For response_mode=form_post the cookie must be SameSite=None; Secure (the lab uses HTTPS for this reason). Also happens if you refresh the callback page.',
      });
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    const { [state]: _used, ...rest } = req.session.oidcTx ?? {};
    req.session.oidcTx = rest;
    trace({ protocol: 'oidc', connection: slug, correlationId: state, step: 'oidc.callback', direction: 'in', summary: `Authorization response received via ${req.method === 'POST' ? 'form_post' : 'query'}`, payload: { method: req.method, parameters: params } });

    let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>;
    try {
      const config = await getOidcConfiguration(conn);
      const currentUrl =
        req.method === 'POST'
          ? new globalThis.Request(`${cfg().publicBaseUrl}${req.originalUrl}`, { method: 'POST', body: new URLSearchParams(req.body as Record<string, string>), headers: { 'content-type': 'application/x-www-form-urlencoded' } })
          : new URL(`${cfg().publicBaseUrl}${req.originalUrl}`);
      tokens = await client.authorizationCodeGrant(
        config,
        currentUrl,
        { pkceCodeVerifier: tx.codeVerifier, expectedState: state, expectedNonce: getDrills(slug).oidcWrongNonce ? 'deliberately-wrong-nonce' : tx.nonce, maxAge: tx.maxAge, idTokenExpected: true },
        tx.redirectUri !== callbackUrl(slug) ? { redirect_uri: tx.redirectUri } : undefined,
      );
    } catch (e: any) {
      const ev = errorEvent(slug, 'oidc.token', `Code redemption / ID token validation failed: ${e.message}`, describeOidcError(e));
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    const claims = (tokens.claims() ?? {}) as Record<string, any>;
    const at = safeDecodeJwt(tokens.access_token);
    trace({
      protocol: 'oidc',
      connection: slug,
      correlationId: state,
      step: 'oidc.token',
      direction: 'in',
      level: 'success',
      summary: `Tokens received for ${claims.preferred_username ?? claims.email ?? claims.sub} (ID token validated: signature, iss, aud, exp, nonce)`,
      payload: { tokenResponse: tokenSummary(tokens), idTokenClaims: claims, accessTokenClaims: at?.claims ?? '(opaque access token)' },
    });
    saveOidcIdentity(req, conn, tokens, claims, at);
    req.session.save(() => res.redirect(ui(slug, '&status=signed-in')));
  };
  r.get('/oidc/:slug/callback', callback);
  r.post('/oidc/:slug/callback', callback);

  // ---------------------------------------------------------------- logout
  r.get('/oidc/:slug/logout', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = oidcConn(slug);
    const key = identityKey('oidc', slug);
    const identity = req.session.identities?.[key];
    const mode = req.query.mode === 'idp' ? 'idp' : 'local';
    removeIdentity(req, key);
    delete req.session.oauth?.[slug];
    if (mode === 'local') {
      trace({ protocol: 'oidc', connection: slug, step: 'oidc.logout.local', level: 'info', summary: 'Local logout: lab session cleared. The IdP session cookie still exists - the next sign-in will likely be silent (SSO).' });
      return req.session.save(() => res.redirect(ui(slug, '&status=logged-out-local')));
    }
    try {
      const config = await getOidcConfiguration(conn);
      if (!config.serverMetadata().end_session_endpoint) throw new Error('IdP metadata has no end_session_endpoint');
      const extra = getProvider(conn.provider).oidc.endSessionParams(conn.config, { idToken: identity?.oidc?.idToken, claims: identity?.claims ?? {} });
      const url = client.buildEndSessionUrl(config, { post_logout_redirect_uri: `${cfg().publicBaseUrl}/oidc/${slug}/logged-out`, state: client.randomState(), ...extra });
      trace({ protocol: 'oidc', connection: slug, step: 'oidc.logout.rp', direction: 'out', summary: 'RP-initiated logout: redirecting to the IdP end_session_endpoint', payload: { url: url.toString(), parameters: Object.fromEntries(url.searchParams) } });
      req.session.save(() => res.redirect(url.toString()));
    } catch (e: any) {
      const ev = errorEvent(slug, 'oidc.logout.rp', `Cannot build logout URL: ${e.message}`, describeOidcError(e));
      req.session.save(() => res.redirect(ui(slug, `&status=error&event=${ev.id}`)));
    }
  });

  r.get('/oidc/:slug/logged-out', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    trace({ protocol: 'oidc', connection: slug, step: 'oidc.logout.complete', direction: 'in', level: 'success', summary: 'IdP redirected back to post_logout_redirect_uri - IdP session ended', payload: { query: req.query } });
    res.redirect(ui(slug, '&status=logged-out-idp'));
  });

  // Called by the IdP in a hidden iframe when the user signs out elsewhere.
  r.get('/oidc/:slug/frontchannel-logout', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const cookie = Boolean(req.headers.cookie?.includes('trustbench_sid'));
    const removed = removeIdentity(req, identityKey('oidc', slug));
    trace({
      protocol: 'oidc',
      connection: slug,
      step: 'oidc.logout.frontchannel',
      direction: 'in',
      level: removed ? 'success' : 'warn',
      summary: removed
        ? 'Front-channel logout: the IdP iframe called us and the lab session was cleared'
        : cookie
          ? 'Front-channel logout called, but there was no signed-in OIDC session for this connection'
          : 'Front-channel logout called WITHOUT the session cookie - the browser blocked third-party cookies, so the app cannot clear its session',
      payload: { query: req.query, cookieSent: cookie },
    });
    res.set('Cache-Control', 'no-store');
    req.session.save(() => res.type('html').send('<!doctype html><title>logged out</title>'));
  });

  // ---------------------------------------------------------------- APIs used by the UI
  r.post('/api/oidc/:slug/refresh', express.json(), async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = oidcConn(slug);
    const key = identityKey('oidc', slug);
    const identity = req.session.identities?.[key];
    if (!identity?.oidc?.refreshToken) return res.status(400).json({ error: 'No refresh token in this session. With Entra, sign in with the offline_access scope.' });
    try {
      const config = await getOidcConfiguration(conn);
      const tokens = await client.refreshTokenGrant(config, identity.oidc.refreshToken);
      const at = safeDecodeJwt(tokens.access_token);
      identity.oidc = {
        ...identity.oidc,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? identity.oidc.refreshToken,
        idToken: tokens.id_token ?? identity.oidc.idToken,
        expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
        accessTokenClaims: at?.claims ?? null,
        accessTokenHeader: at?.header ?? null,
        scope: tokens.scope,
        refreshedAt: new Date().toISOString(),
      };
      putIdentity(req, identity);
      trace({ protocol: 'oidc', connection: slug, step: 'oidc.refresh', direction: 'in', level: 'success', summary: `Refresh token grant succeeded${tokens.refresh_token ? ' (refresh token rotated)' : ''}`, payload: { tokenResponse: tokenSummary(tokens), accessTokenClaims: at?.claims } });
      res.json({ ok: true });
    } catch (e: any) {
      const ev = errorEvent(slug, 'oidc.refresh', `Refresh failed: ${e.message}`, describeOidcError(e));
      res.status(400).json({ error: e.message, event: ev.id });
    }
  });

  r.get('/api/oidc/:slug/userinfo', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = oidcConn(slug);
    const identity = req.session.identities?.[identityKey('oidc', slug)];
    if (!identity?.oidc?.accessToken) return res.status(400).json({ error: 'Not signed in' });
    try {
      const config = await getOidcConfiguration(conn);
      const info = await client.fetchUserInfo(config, identity.oidc.accessToken, identity.subject);
      trace({ protocol: 'oidc', connection: slug, step: 'oidc.userinfo', level: 'success', summary: 'UserInfo endpoint returned claims', payload: info });
      res.json(info);
    } catch (e: any) {
      const ev = errorEvent(slug, 'oidc.userinfo', `UserInfo failed: ${e.message}`, describeOidcError(e));
      res.status(400).json({ error: e.message, event: ev.id });
    }
  });

  r.get('/api/oidc/:slug/graph/:what', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const identity = req.session.identities?.[identityKey('oidc', slug)];
    if (!identity?.oidc?.accessToken) return res.status(400).json({ error: 'Not signed in' });
    const paths: Record<string, string> = {
      me: '/v1.0/me',
      memberOf: '/v1.0/me/memberOf?$select=id,displayName',
      appRoleAssignments: '/v1.0/me/appRoleAssignments',
    };
    const path = paths[String(req.params.what)];
    if (!path) return res.status(404).json({ error: 'unknown Graph call' });
    const resp = await fetch(`https://graph.microsoft.com${path}`, { headers: { authorization: `Bearer ${identity.oidc.accessToken}` } });
    const body = await resp.json().catch(() => null);
    // A CAE or authentication-context claims challenge: 401 + WWW-Authenticate with error="insufficient_claims" and base64 claims.
    const challenge = resp.status === 401 ? parseClaimsChallenge(resp.headers.get('www-authenticate')) : null;
    trace({
      protocol: 'oidc',
      connection: slug,
      step: challenge ? 'graph.claims_challenge' : 'graph.call',
      direction: 'out',
      level: resp.ok ? 'success' : 'error',
      summary: challenge
        ? `GET graph.microsoft.com${path} → 401 claims challenge (${challenge.error ?? 'no error code'}): the token was revoked or does not meet a policy; sign in again with the requested claims`
        : `GET graph.microsoft.com${path} → ${resp.status}`,
      payload: { status: resp.status, body, ...(challenge ? { wwwAuthenticate: resp.headers.get('www-authenticate'), challenge } : {}) },
    });
    if (resp.ok && req.params.what === 'memberOf' && Array.isArray((body as any)?.value)) {
      identity.groups = (body as any).value.map((g: any) => g.id);
      identity.notes = [...(identity.notes ?? []), `Loaded ${identity.groups.length} groups from Graph (overage resolution).`];
      putIdentity(req, identity);
    }
    const hint = challenge
      ? 'Graph sent a claims challenge. With CAE this means the session was revoked (or an IP policy no longer matches) before the token expired. Send the user back to sign in with these claims.'
      : resp.status === 403
        ? 'Graph returned 403: the token lacks the needed delegated permission (memberOf needs GroupMember.Read.All or Directory.Read.All with consent).'
        : undefined;
    res.status(resp.ok ? 200 : resp.status).json({ status: resp.status, body, challenge: challenge ?? undefined, hint });
  });

  return r;
}

export function saveOidcIdentity(
  req: Request,
  conn: Connection<OidcConnConfig>,
  tokens: client.TokenEndpointResponse,
  claims: Record<string, any>,
  at: ReturnType<typeof safeDecodeJwt>,
) {
  const n = normalizeOidc(conn.provider, conn.slug, claims, at?.claims as Record<string, any> | undefined);
  const identity: Identity = {
    key: n.key,
    protocol: 'oidc',
    connection: conn.slug,
    provider: conn.provider,
    subject: n.subject,
    name: n.name,
    email: n.email,
    roles: n.roles,
    groups: n.groups,
    claims,
    notes: n.notes,
    signedInAt: new Date().toISOString(),
    oidc: {
      idToken: tokens.id_token,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      tokenType: tokens.token_type,
      scope: tokens.scope,
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
      idTokenClaims: claims,
      accessTokenClaims: at?.claims ?? null,
      accessTokenHeader: at?.header ?? null,
      groupsOverage: n.groupsOverage,
    },
  };
  putIdentity(req, identity);
  return identity;
}

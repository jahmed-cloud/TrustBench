// OAuth 2.0 grant playground: client credentials, device code, multi-resource refresh,
// and calls to the protected lab API (scopes / app roles / on-behalf-of).
import express, { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import * as client from 'openid-client';
import { cfg } from '../config.ts';
import { requireConnection } from '../connections.ts';
import type { OidcConnConfig } from '../providers/types.ts';
import { getProvider } from '../providers/index.ts';
import { identityKey, putIdentity, type OAuthToken } from '../identity.ts';
import { trace } from '../trace.ts';
import { lookupAadsts } from '../dictionaries/aadsts.ts';
import { safeDecodeJwt } from '../tools/jwt.ts';
import { describeOidcError, getOidcConfiguration } from '../oidc/client.ts';
import { tokenSummary } from '../oidc/routes.ts';

type DeviceFlow = {
  id: string;
  slug: string;
  sessionId: string;
  status: 'pending' | 'complete' | 'error';
  response: client.DeviceAuthorizationResponse;
  startedAt: number;
  token?: OAuthToken;
  idTokenClaims?: Record<string, unknown>;
  error?: unknown;
  controller: AbortController;
};

const deviceFlows = new Map<string, DeviceFlow>();

export function resetOauthState() {
  for (const f of deviceFlows.values()) f.controller.abort();
  deviceFlows.clear();
}

function oauthError(slug: string, step: string, summary: string, e: any) {
  const d = describeOidcError(e);
  const known = lookupAadsts(String(d.error_description ?? d.message ?? ''));
  return trace({ protocol: 'oauth2', connection: slug, step, level: 'error', summary: known ? `${summary} - ${known.code}: ${known.title}` : summary, payload: { ...d, explanation: known } });
}

function storeToken(req: Request, slug: string, kind: string, tokens: client.TokenEndpointResponse) {
  const decoded = safeDecodeJwt(tokens.access_token);
  const token: OAuthToken = {
    kind,
    accessToken: tokens.access_token,
    claims: decoded?.claims ?? null,
    scope: tokens.scope,
    expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
    obtainedAt: new Date().toISOString(),
    refreshToken: tokens.refresh_token,
  };
  req.session.oauth = { ...(req.session.oauth ?? {}), [slug]: { ...(req.session.oauth?.[slug] ?? {}), [kind]: token } };
  return token;
}

export function oauth2Router() {
  const r = Router();
  r.use('/api/oauth2', express.json());

  r.get('/api/oauth2/:slug/tokens', (req: Request, res: Response) => {
    res.json(req.session.oauth?.[String(req.params.slug)] ?? {});
  });

  // Client credentials (app-only, no user)
  r.post('/api/oauth2/:slug/client-credentials', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = requireConnection<OidcConnConfig>(slug, 'oidc');
    const fallback = conn.provider === 'entra' ? (conn.config.apiAppId ? `api://${conn.config.apiAppId}/.default` : 'https://graph.microsoft.com/.default') : conn.config.apiScope || '';
    const scope = String(req.body?.scope || fallback);
    try {
      const config = await getOidcConfiguration(conn);
      trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.client_credentials', direction: 'out', summary: `POST token endpoint grant_type=client_credentials scope=${scope}`, payload: { tokenEndpoint: config.serverMetadata().token_endpoint, scope, clientAuth: conn.config.clientAuth } });
      const tokens = await client.clientCredentialsGrant(config, { scope });
      const token = storeToken(req, slug, 'client_credentials', tokens);
      trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.client_credentials', direction: 'in', level: 'success', summary: `App-only token issued (roles: ${JSON.stringify((token.claims as any)?.roles ?? [])})`, payload: { tokenResponse: tokenSummary(tokens), claims: token.claims } });
      req.session.save(() => res.json(token));
    } catch (e: any) {
      const ev = oauthError(slug, 'oauth2.client_credentials', `Client credentials failed: ${e.message}`, e);
      res.status(400).json({ error: e.message, event: ev.id });
    }
  });

  // Device authorization grant (input-constrained devices, CLIs)
  r.post('/api/oauth2/:slug/device/start', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = requireConnection<OidcConnConfig>(slug, 'oidc');
    const publicClient = req.body?.publicClient !== false;
    const scope = String(req.body?.scope || 'openid profile offline_access');
    try {
      const config = await getOidcConfiguration(conn, { publicClient });
      const response = await client.initiateDeviceAuthorization(config, { scope });
      const flow: DeviceFlow = { id: randomUUID(), slug, sessionId: req.sessionID, status: 'pending', response, startedAt: Date.now(), controller: new AbortController() };
      deviceFlows.set(flow.id, flow);
      trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.device.start', direction: 'in', level: 'success', summary: `Device code issued - user code ${response.user_code} at ${response.verification_uri}`, payload: { ...response, device_code: `${response.device_code.slice(0, 12)}…`, publicClient, scope } });
      client
        .pollDeviceAuthorizationGrant(config, response, undefined, { signal: flow.controller.signal })
        .then((tokens) => {
          const decoded = safeDecodeJwt(tokens.access_token);
          flow.status = 'complete';
          flow.idTokenClaims = (tokens.claims() as Record<string, unknown> | undefined) ?? undefined;
          flow.token = { kind: 'device_code', accessToken: tokens.access_token, claims: decoded?.claims ?? null, scope: tokens.scope, expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined, obtainedAt: new Date().toISOString(), refreshToken: tokens.refresh_token };
          trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.device.complete', level: 'success', summary: `Device code flow completed for ${(flow.idTokenClaims as any)?.preferred_username ?? 'user'}`, payload: { tokenResponse: tokenSummary(tokens), idTokenClaims: flow.idTokenClaims } });
        })
        .catch((e: any) => {
          if (flow.controller.signal.aborted) return;
          flow.status = 'error';
          flow.error = describeOidcError(e);
          oauthError(slug, 'oauth2.device.complete', `Device code flow failed: ${e.message}`, e);
        });
      req.session.deviceFlows = [...(req.session.deviceFlows ?? []), flow.id];
      req.session.save(() => res.json({ id: flow.id, ...response, device_code: undefined }));
    } catch (e: any) {
      const ev = oauthError(slug, 'oauth2.device.start', `Device authorization failed: ${e.message}`, e);
      res.status(400).json({ error: e.message, event: ev.id, hint: publicClient ? 'Public client: enable "Allow public client flows" on the app registration.' : undefined });
    }
  });

  r.get('/api/oauth2/device/:id', (req: Request, res: Response) => {
    const flow = deviceFlows.get(String(req.params.id));
    if (!flow || flow.sessionId !== req.sessionID) return res.status(404).json({ error: 'unknown device flow' });
    if (flow.status === 'complete' && flow.token) {
      req.session.oauth = { ...(req.session.oauth ?? {}), [flow.slug]: { ...(req.session.oauth?.[flow.slug] ?? {}), device_code: flow.token } };
    }
    const { controller: _c, sessionId: _s, ...rest } = flow;
    req.session.save(() => res.json({ ...rest, response: { ...flow.response, device_code: undefined } }));
  });

  r.post('/api/oauth2/device/:id/cancel', (req: Request, res: Response) => {
    const flow = deviceFlows.get(String(req.params.id));
    if (flow && flow.sessionId === req.sessionID) {
      flow.controller.abort();
      deviceFlows.delete(flow.id);
    }
    res.json({ ok: true });
  });

  // Exchange the user's refresh token for an access token to ANOTHER resource (the lab API).
  r.post('/api/oauth2/:slug/api-token', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = requireConnection<OidcConnConfig>(slug, 'oidc');
    const identity = req.session.identities?.[identityKey('oidc', slug)];
    if (!identity?.oidc?.refreshToken) return res.status(400).json({ error: 'Sign in first - the lab uses your refresh token to get a token for the API (with Entra, include offline_access in the sign-in scopes).' });
    const write = req.body?.write === true;
    const scope = String(req.body?.scope || [conn.config.apiScope, write ? conn.config.apiWriteScope : ''].filter(Boolean).join(' '));
    if (!scope) return res.status(400).json({ error: 'Configure the Lab API scope on the connection first.' });
    try {
      const config = await getOidcConfiguration(conn);
      trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.refresh_for_api', direction: 'out', summary: `refresh_token grant for scope "${scope}"`, payload: { scope, note: getProvider(conn.provider).oidc.capabilities.refreshUpscope ? 'Entra refresh tokens are multi-resource: one refresh token can mint access tokens for any consented API.' : 'This IdP only narrows scopes on refresh: the API scope must already be in the sign-in grant.' } });
      const tokens = await client.refreshTokenGrant(config, identity.oidc.refreshToken, { scope });
      if (tokens.refresh_token) {
        identity.oidc.refreshToken = tokens.refresh_token;
        putIdentity(req, identity);
      }
      const token = storeToken(req, slug, 'api', tokens);
      const granted = String((token.claims as any)?.scp ?? (token.claims as any)?.scope ?? tokens.scope ?? '').split(' ');
      const missing = scope.split(' ').filter((s) => s && !s.endsWith('/.default') && !granted.includes(s) && !granted.includes(s.split('/').pop()!));
      const upscope = getProvider(conn.provider).oidc.capabilities.refreshUpscope;
      if (missing.length) {
        const warning = upscope
          ? `The token does not carry ${missing.join(', ')}. Check that the API permission is granted (admin consent) for this app.`
          : `The token does not carry ${missing.join(', ')}. This IdP can only narrow scopes on a refresh_token grant, never add new ones: sign in again with the API scope requested (the lab adds it automatically for this provider unless you opted out).`;
        trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.refresh_for_api', level: 'warn', summary: warning, payload: { requested: scope, granted } });
        (token as any).warning = warning;
      }
      trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.refresh_for_api', direction: 'in', level: 'success', summary: `Access token for the lab API issued (aud ${JSON.stringify((token.claims as any)?.aud)}, scp "${(token.claims as any)?.scp ?? (token.claims as any)?.scope ?? ''}")`, payload: { tokenResponse: tokenSummary(tokens), claims: token.claims } });
      req.session.save(() => res.json(token));
    } catch (e: any) {
      const ev = oauthError(slug, 'oauth2.refresh_for_api', `Could not get an API token: ${e.message}`, e);
      res.status(400).json({ error: e.message, event: ev.id });
    }
  });

  // Call the protected lab API with one of the tokens held in the session.
  r.post('/api/oauth2/:slug/call', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = requireConnection<OidcConnConfig>(slug, 'oidc');
    const which = String(req.body?.token ?? 'api');
    const method = req.body?.method === 'POST' ? 'POST' : 'GET';
    const path = ['/public', '/data', '/obo/me'].includes(req.body?.path) ? String(req.body.path) : '/data';
    const identity = req.session.identities?.[identityKey('oidc', slug)];
    const token = which === 'user' ? identity?.oidc?.accessToken : which === 'id_token' ? identity?.oidc?.idToken : which === 'none' ? undefined : req.session.oauth?.[slug]?.[which]?.accessToken;
    if (which !== 'none' && !token) return res.status(400).json({ error: `No "${which}" token in this session yet.` });
    if (path === '/obo/me' && !getProvider(conn.provider).oidc.capabilities.obo) return res.status(400).json({ error: 'On-behalf-of is an Entra lab (this provider does not support the jwt-bearer OBO grant).' });
    const url = `${cfg().labApiUrl}${path}`;
    const resp = await fetch(url, { method, headers: token ? { authorization: `Bearer ${token}` } : {} });
    const body = await resp.json().catch(() => null);
    const result = { request: { method, url: `${cfg().publicBaseUrl}/lab-api${path}`, token: which }, status: resp.status, wwwAuthenticate: resp.headers.get('www-authenticate'), body };
    trace({ protocol: 'oauth2', connection: slug, step: 'oauth2.call_api', direction: 'out', level: resp.ok ? 'success' : 'warn', summary: `${method} /lab-api${path} with ${which} token → ${resp.status}`, payload: result });
    res.json(result);
  });

  return r;
}

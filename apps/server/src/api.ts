// General lab APIs: state, connections, drills, trace (incl. SSE), tools, service health, internal endpoints.
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { cfg } from './config.ts';
import {
  connectionStatus, deleteConnection, endpoints, getConnection, listConnections, maskConnection,
  requireConnection, saveConnection, setupItems,
} from './connections.ts';
import { deleteCertsFor, certInfo } from './certs.ts';
import { getProvider, listProviders } from './providers/index.ts';
import type { OidcConnConfig } from './providers/types.ts';
import { sessionIdentities, summarize } from './identity.ts';
import { getPolicy } from './rbac.ts';
import { setSetting } from './settings.ts';
import { DRILL_INFO, getDrills, setDrills } from './drills.ts';
import { clearTrace, listTrace, redact, subscribe, trace } from './trace.ts';
import { AADSTS, lookupAadsts } from './dictionaries/aadsts.ts';
import { KRB_ERRORS } from './dictionaries/krb.ts';
import { CLAIMS, explainClaims } from './dictionaries/claims.ts';
import { inspectJwt } from './tools/jwt.ts';
import { decodeSamlMessage, inspectSamlXml } from './saml/inspect.ts';
import { clientCert, fetchDiscovery, getOidcConfiguration, invalidateOidc } from './oidc/client.ts';
import { createCert } from './certs.ts';
import { clientCertId } from './oidc/client.ts';

function requireInternal(req: Request, res: Response, next: NextFunction) {
  if (req.get('x-internal-token') !== cfg().internalToken) return res.status(401).json({ error: 'unauthorized' });
  next();
}

export function apiRouter() {
  const r = Router();
  r.use('/api', express.json({ limit: '2mb' }));

  r.get('/healthz', (_req, res) => res.json({ ok: true }));

  r.get('/api/state', (req: Request, res: Response) => {
    res.json({
      publicBaseUrl: cfg().publicBaseUrl,
      connections: listConnections().map((c) => ({ ...maskConnection(c), status: connectionStatus(c), endpoints: endpoints(c), capabilities: c.protocol === 'oidc' ? getProvider(c.provider).oidc.capabilities : undefined })),
      identities: sessionIdentities(req).map(summarize),
      providers: listProviders(),
    });
  });

  r.get('/api/session', (req: Request, res: Response) => {
    const identities = sessionIdentities(req).map((i) => ({
      ...i,
      explainedClaims: explainClaims(i.claims),
      explainedAccessClaims: i.oidc?.accessTokenClaims ? explainClaims(i.oidc.accessTokenClaims) : undefined,
    }));
    res.json({ identities, oauth: req.session.oauth ?? {} });
  });

  r.get('/api/services', async (_req: Request, res: Response) => {
    const c = cfg();
    const probe = async (name: string, url: string, headers: Record<string, string> = {}) => {
      try {
        const resp = await fetch(url, { headers, signal: AbortSignal.timeout(1500) });
        return { name, ok: resp.status < 500, status: resp.status };
      } catch (e: any) {
        return { name, ok: false, error: e.cause?.code ?? e.name };
      }
    };
    const internal = { 'x-internal-token': c.internalToken };
    res.json(
      await Promise.all([
        probe('lab-api', `${c.labApiUrl}/healthz`),
        probe('kdc', `${c.kdcAgentUrl}/status`, internal),
        probe('krb-app', `${c.krbAppUrl}/healthz`),
        probe('krb-client', `${c.krbClientUrl}/`, internal),
        probe('keycloak (profile test)', `${c.keycloakBackchannelUrl}/realms/trustbench`),
        probe('cloudflared (profile tunnel)', `${c.cloudflaredMetricsUrl}/quicktunnel`),
        probe('entra-cli (profile tools)', `${c.entraCliUrl}/healthz`),
      ]),
    );
  });

  // ---------------------------------------------------------------- connections
  r.get('/api/providers', (_req, res) => res.json(listProviders()));

  r.get('/api/connections', (_req, res) => res.json(listConnections().map((c) => ({ ...maskConnection(c), status: connectionStatus(c), endpoints: endpoints(c) }))));

  r.get('/api/connections/:slug', (req: Request, res: Response) => {
    const c = getConnection(String(req.params.slug));
    if (!c) return res.status(404).json({ error: 'not found' });
    res.json({ ...maskConnection(c), status: connectionStatus(c), endpoints: endpoints(c), setup: setupItems(c) });
  });

  r.put('/api/connections/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const body = req.body ?? {};
    const existing = getConnection(slug);
    const saved = saveConnection({
      slug,
      provider: String(body.provider ?? existing?.provider ?? 'generic'),
      protocol: (body.protocol ?? existing?.protocol ?? 'oidc') === 'saml' ? 'saml' : 'oidc',
      name: String(body.name ?? existing?.name ?? slug),
      config: body.config ?? {},
    });
    invalidateOidc(slug);
    trace({ protocol: saved.protocol, connection: slug, step: 'connection.saved', level: 'info', summary: `Connection "${saved.name}" saved` });
    res.json({ ...maskConnection(saved), status: connectionStatus(saved), endpoints: endpoints(saved), setup: setupItems(saved) });
  });

  r.delete('/api/connections/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    deleteConnection(slug);
    deleteCertsFor(slug);
    invalidateOidc(slug);
    res.json({ ok: true });
  });

  r.post('/api/connections/:slug/test', async (req: Request, res: Response) => {
    const conn = requireConnection<OidcConnConfig>(String(req.params.slug), 'oidc');
    try {
      const d = await fetchDiscovery(conn);
      await getOidcConfiguration(conn);
      const m = d.metadata as Record<string, any>;
      const issuerOk = m.issuer === d.expectedIssuer;
      trace({ protocol: 'oidc', connection: conn.slug, step: 'oidc.discovery', level: issuerOk ? 'success' : 'warn', summary: `Discovery OK from ${d.url}${issuerOk ? '' : ` - issuer ${m.issuer} differs from expected ${d.expectedIssuer}`}`, payload: d });
      res.json({
        ok: true,
        discoveryUrl: d.url,
        issuer: m.issuer,
        expectedIssuer: d.expectedIssuer,
        issuerMatches: issuerOk,
        endpoints: { authorization: m.authorization_endpoint, token: m.token_endpoint, end_session: m.end_session_endpoint, jwks: m.jwks_uri, userinfo: m.userinfo_endpoint, device_authorization: m.device_authorization_endpoint },
        rewrittenForBackchannel: d.rewritten,
        supported: { scopes: m.scopes_supported, response_modes: m.response_modes_supported, claims: m.claims_supported, token_endpoint_auth_methods: m.token_endpoint_auth_methods_supported, code_challenge_methods: m.code_challenge_methods_supported },
      });
    } catch (e: any) {
      trace({ protocol: 'oidc', connection: conn.slug, step: 'oidc.discovery', level: 'error', summary: e.message });
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  r.get('/api/connections/:slug/client-cert', (req: Request, res: Response) => {
    const c = clientCert(String(req.params.slug));
    res.json(c.info);
  });
  r.get('/api/connections/:slug/client-cert.pem', (req: Request, res: Response) => {
    const c = clientCert(String(req.params.slug));
    res.attachment(`trustbench-${req.params.slug}-client.cer`).type('application/x-pem-file').send(c.certPem);
  });
  r.post('/api/connections/:slug/client-cert/rotate', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const c = createCert(clientCertId(slug), 'oidc-client', `trustbench-${slug}-client`);
    invalidateOidc(slug);
    trace({ protocol: 'oidc', connection: slug, step: 'cert.rotate', level: 'warn', summary: `New client certificate ${c.thumbprint} - upload it to the app registration before using private_key_jwt.` });
    res.json(certInfo(c.certPem));
  });

  // ---------------------------------------------------------------- drills
  r.get('/api/drills/:slug', (req: Request, res: Response) => res.json({ drills: getDrills(String(req.params.slug)), info: DRILL_INFO }));
  r.put('/api/drills/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const d = setDrills(slug, req.body ?? {});
    invalidateOidc(slug);
    trace({ protocol: 'admin', connection: slug, step: 'drills.updated', level: Object.keys(d).length ? 'warn' : 'info', summary: Object.keys(d).length ? `Break-it drills ON for ${slug}: ${Object.keys(d).join(', ')}` : `All drills off for ${slug}` });
    res.json({ drills: d });
  });

  // ---------------------------------------------------------------- trace
  r.get('/api/trace', (req: Request, res: Response) => {
    res.json(listTrace({ protocol: (req.query.protocol as string) || undefined, connection: (req.query.connection as string) || undefined, sinceId: Number(req.query.since ?? 0) || undefined, limit: Number(req.query.limit ?? 300) }));
  });
  r.get('/api/trace/export', (_req: Request, res: Response) => {
    res.attachment(`trustbench-trace-${new Date().toISOString().replace(/[:.]/g, '-')}.json`).json({ exportedAt: new Date().toISOString(), note: 'Secrets and tokens are redacted.', events: redact(listTrace({ limit: 2000 })) });
  });
  r.get('/api/trace/:id', (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const e = listTrace({ sinceId: id - 1, limit: 2000 }).find((x) => x.id === id);
    if (!e) return res.status(404).json({ error: 'not found' });
    res.json(e);
  });
  r.delete('/api/trace', (_req: Request, res: Response) => {
    clearTrace();
    res.json({ ok: true });
  });
  r.get('/api/trace-stream', (req: Request, res: Response) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write('retry: 3000\n\n');
    const unsubscribe = subscribe((e) => res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`));
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  // ---------------------------------------------------------------- tools
  r.post('/api/tools/jwt', async (req: Request, res: Response) => {
    try {
      res.json(await inspectJwt(String(req.body?.token ?? ''), { validate: !!req.body?.validate, jwksUri: req.body?.jwksUri || undefined, audience: req.body?.audience || undefined }));
    } catch (e: any) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  });
  r.post('/api/tools/saml', (req: Request, res: Response) => {
    try {
      const d = decodeSamlMessage(String(req.body?.input ?? ''));
      res.json({ binding: d.binding, relayState: d.relayState, inspection: inspectSamlXml(d.xml) });
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });
  r.get('/api/tools/errors', (req: Request, res: Response) => {
    const q = String(req.query.q ?? '').toLowerCase().trim();
    const all = [...AADSTS, ...KRB_ERRORS.map((k) => k.entry)];
    const direct = q ? lookupAadsts(q.toUpperCase().startsWith('AADSTS') ? q.toUpperCase() : /^\d+$/.test(q) ? `AADSTS${q}` : '') : undefined;
    const list = q ? all.filter((e) => `${e.code} ${e.title} ${e.cause} ${e.fix}`.toLowerCase().includes(q)) : all;
    res.json(direct && !list.some((e) => e.code === direct.code) ? [direct, ...list] : list);
  });
  r.get('/api/tools/claims', (_req, res) => res.json(CLAIMS));

  // ---------------------------------------------------------------- internal (container-to-container only; blocked by Caddy)
  r.use('/internal', requireInternal, express.json({ limit: '2mb' }));
  r.post('/internal/trace', (req: Request, res: Response) => {
    const b = req.body ?? {};
    trace({ protocol: String(b.protocol ?? 'internal'), connection: b.connection, step: String(b.step ?? 'event'), direction: b.direction, level: ['info', 'success', 'warn', 'error'].includes(b.level) ? b.level : 'info', summary: String(b.summary ?? ''), payload: b.payload });
    res.json({ ok: true });
  });
  r.get('/internal/kerberos/policy', (_req, res) => {
    const p = getPolicy();
    res.json({ principalRoles: p.kerberosRoleMap, resources: p.resources });
  });
  r.post('/internal/kerberos/identity', (req: Request, res: Response) => {
    setSetting('kerberos.lastIdentity', { principal: String(req.body?.principal ?? ''), roles: req.body?.roles ?? [], at: new Date().toISOString() });
    res.json({ ok: true });
  });
  r.get('/internal/lab-api-config', async (_req: Request, res: Response) => {
    const trusted = [];
    for (const c of listConnections().filter((x) => x.protocol === 'oidc')) {
      const conf = c.config as OidcConnConfig;
      if (getProvider(c.provider).oidc.missing(conf).length) continue;
      const t = getProvider(c.provider).oidc.labApi(conf);
      if (!t) continue;
      let jwksUri = t.jwksUri;
      if (!jwksUri) {
        try {
          jwksUri = (await getOidcConfiguration(c as any)).serverMetadata().jwks_uri;
        } catch {
          continue;
        }
      }
      trusted.push({ connection: c.slug, provider: c.provider, ...t, jwksUri });
    }
    res.json({ trusted });
  });

  return r;
}

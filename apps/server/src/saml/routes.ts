// SAML 2.0 service provider: SP-initiated + IdP-initiated SSO, assertion inspection, metadata,
// single logout (SP- and IdP-initiated).
import express, { Router, type Request, type Response } from 'express';
import type { Profile } from '@node-saml/node-saml';
import { certInfo } from '../certs.ts';
import { requireConnection, resolveSaml, updateConfig, type Connection } from '../connections.ts';
import type { SamlConnConfig } from '../providers/types.ts';
import { identityKey, normalizeSaml, putIdentity, removeIdentity, type Identity } from '../identity.ts';
import { trace } from '../trace.ts';
import { buildSaml, explainSamlError, spCerts, spUrls } from './sp.ts';
import { decodeSamlMessage, diagnoseResponse, inspectSamlXml, parseIdpMetadata } from './inspect.ts';

const ui = (slug: string, extra = '') => `/test/saml?conn=${encodeURIComponent(slug)}${extra}`;
const samlConn = (slug: string) => requireConnection<SamlConnConfig>(slug, 'saml');

function safeInspect(xml: string) {
  try {
    return inspectSamlXml(xml);
  } catch (e: any) {
    return { type: 'unparseable', error: e.message } as any;
  }
}

function decodeFromUrl(url: string) {
  try {
    const d = decodeSamlMessage(url);
    return { binding: d.binding, ...safeInspect(d.xml) };
  } catch {
    return undefined;
  }
}

function safeRelay(relay: unknown): string | undefined {
  const r = typeof relay === 'string' ? relay : '';
  return r.startsWith('/') && !r.startsWith('//') && !r.includes('\\') ? r : undefined;
}

function attributesFrom(insp: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const a of insp?.assertion?.attributes ?? []) out[a.name] = a.values.length === 1 ? a.values[0] : a.values;
  return out;
}

export function samlRouter() {
  const r = Router();
  r.use('/saml', express.urlencoded({ extended: false, limit: '2mb' }));

  r.get('/saml/:slug/metadata', (req: Request, res: Response) => {
    const conn = samlConn(String(req.params.slug));
    const { saml, encryption, signing } = buildSaml(conn, { signRequests: true, requireIdpCert: false });
    const xml = saml.generateServiceProviderMetadata(encryption.certPem, signing.certPem);
    if (req.query.download) res.attachment(`trustbench-${conn.slug}-sp-metadata.xml`);
    res.type('application/samlmetadata+xml').send(xml);
  });

  r.get('/saml/:slug/login', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = samlConn(slug);
    const q = req.query as Record<string, string>;
    try {
      const { saml, conf, drills } = buildSaml(conn, { forceAuthn: q.forceAuthn === '1', passive: q.passive === '1', nameIdFormat: q.nameIdFormat });
      if (!conf.entryPoint) throw Object.assign(new Error('No IdP SSO URL - import metadata or set the tenant ID.'), { status: 400 });
      const relayState = typeof q.relayState === 'string' ? q.relayState : '';
      const url = await saml.getAuthorizeUrlAsync(relayState, undefined, {});
      const decoded = decodeFromUrl(url);
      trace({
        protocol: 'saml',
        connection: slug,
        correlationId: (decoded as any)?.id,
        step: 'saml.authnrequest',
        direction: 'out',
        summary: `SP-initiated: redirecting to ${new URL(url).host} with an AuthnRequest (HTTP-Redirect binding${conf.signAuthnRequest ? ', signed' : ''})`,
        payload: { url, authnRequest: decoded, relayState, drills },
      });
      res.redirect(url);
    } catch (e: any) {
      const ev = trace({ protocol: 'saml', connection: slug, step: 'saml.authnrequest', level: 'error', summary: `Cannot start SAML sign-in: ${e.message}` });
      res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
  });

  r.post('/saml/:slug/acs', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = samlConn(slug);
    const samlResponse = String(req.body?.SAMLResponse ?? '');
    if (!samlResponse) {
      const ev = trace({ protocol: 'saml', connection: slug, step: 'saml.acs', level: 'error', summary: 'POST to ACS without a SAMLResponse' });
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    const xml = Buffer.from(samlResponse, 'base64').toString('utf8');
    let inspection = safeInspect(xml);
    let built: ReturnType<typeof buildSaml>;
    try {
      built = buildSaml(conn);
    } catch (e: any) {
      const ev = trace({ protocol: 'saml', connection: slug, step: 'saml.acs', level: 'error', summary: e.message, payload: { inspection } });
      return res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
    let checks = diagnoseResponse(inspection, built.expectations);
    const idpInitiated = !inspection.inResponseTo;
    trace({ protocol: 'saml', connection: slug, correlationId: inspection.inResponseTo, step: 'saml.response', direction: 'in', summary: `SAMLResponse received at the ACS (${idpInitiated ? 'IdP-initiated' : 'SP-initiated'})`, payload: { relayState: req.body?.RelayState, inspection, checks } });
    try {
      const { profile } = await built.saml.validatePostResponseAsync({ SAMLResponse: samlResponse });
      if (!profile) throw new Error('No profile in response');
      const assertionXml = profile.getAssertionXml?.();
      if (inspection.encryptedAssertion && assertionXml) {
        const dec = safeInspect(assertionXml);
        inspection = { ...inspection, assertion: dec.assertion, decryptedAssertion: true };
        checks = diagnoseResponse(inspection, built.expectations);
      }
      const attributes = attributesFrom(inspection);
      const n = normalizeSaml(conn.provider, slug, built.conf, { nameID: profile.nameID, attributes });
      const identity: Identity = {
        ...n,
        signedInAt: new Date().toISOString(),
        saml: {
          issuer: profile.issuer,
          nameID: profile.nameID,
          nameIDFormat: profile.nameIDFormat,
          sessionIndex: profile.sessionIndex,
          idpInitiated,
          inspection,
          checks,
          responseXml: xml.length < 300_000 ? xml : undefined,
          assertionXml: assertionXml && assertionXml.length < 300_000 ? assertionXml : undefined,
        },
      };
      putIdentity(req, identity);
      trace({ protocol: 'saml', connection: slug, correlationId: inspection.inResponseTo, step: 'saml.validated', direction: 'in', level: 'success', summary: `Assertion validated for ${profile.nameID} (roles: ${n.roles.join(', ') || 'none'})`, payload: { nameID: profile.nameID, nameIDFormat: profile.nameIDFormat, sessionIndex: profile.sessionIndex, attributes } });
      const relay = safeRelay(req.body?.RelayState);
      req.session.save(() => res.redirect(relay ?? ui(slug, '&status=signed-in')));
    } catch (e: any) {
      const ev = trace({ protocol: 'saml', connection: slug, correlationId: inspection.inResponseTo, step: 'saml.validated', direction: 'in', level: 'error', summary: `Response rejected: ${e.message}`, payload: { error: e.message, explanation: explainSamlError(e.message), checks, failedChecks: checks.filter((c) => c.status === 'fail'), drills: built.drills } });
      res.redirect(ui(slug, `&status=error&event=${ev.id}`));
    }
  });

  r.get('/saml/:slug/logout', async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = samlConn(slug);
    const key = identityKey('saml', slug);
    const identity = req.session.identities?.[key];
    removeIdentity(req, key);
    if (req.query.mode !== 'idp' || !identity?.saml) {
      trace({ protocol: 'saml', connection: slug, step: 'saml.logout.local', summary: 'Local logout: lab session cleared, IdP session untouched (next sign-in will be silent SSO).' });
      return req.session.save(() => res.redirect(ui(slug, '&status=logged-out-local')));
    }
    try {
      const { saml } = buildSaml(conn, { signRequests: true });
      const profile = { issuer: identity.saml.issuer, nameID: identity.saml.nameID, nameIDFormat: identity.saml.nameIDFormat, sessionIndex: identity.saml.sessionIndex } as Profile;
      const url = await saml.getLogoutUrlAsync(profile, '', {});
      trace({ protocol: 'saml', connection: slug, step: 'saml.logout.request', direction: 'out', summary: `SP-initiated single logout → ${new URL(url).host}`, payload: { url, logoutRequest: decodeFromUrl(url) } });
      req.session.save(() => res.redirect(url));
    } catch (e: any) {
      const ev = trace({ protocol: 'saml', connection: slug, step: 'saml.logout.request', level: 'error', summary: `Cannot build LogoutRequest: ${e.message}` });
      req.session.save(() => res.redirect(ui(slug, `&status=error&event=${ev.id}`)));
    }
  });

  const slo = async (req: Request, res: Response) => {
    const slug = String(req.params.slug);
    const conn = samlConn(slug);
    const key = identityKey('saml', slug);
    const rawQuery = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    const body = (req.body ?? {}) as Record<string, string>;
    const message = req.method === 'POST' ? body.SAMLRequest ?? body.SAMLResponse : (req.query.SAMLRequest ?? req.query.SAMLResponse);
    if (!message) return res.redirect(ui(slug));
    const decoded = (() => {
      try {
        const d = decodeSamlMessage(req.method === 'POST' ? String(message) : rawQuery);
        return safeInspect(d.xml);
      } catch {
        return undefined;
      }
    })();
    const isRequest = req.method === 'POST' ? !!body.SAMLRequest : !!req.query.SAMLRequest;
    const { saml } = buildSaml(conn, { signRequests: true });
    try {
      const result =
        req.method === 'POST'
          ? isRequest
            ? await saml.validatePostRequestAsync(body)
            : await saml.validatePostResponseAsync(body)
          : await saml.validateRedirectAsync(rawQuery);
      removeIdentity(req, key);
      if (isRequest && result.profile) {
        const responseUrl = await saml.getLogoutResponseUrlAsync(result.profile, (result as any).relayState ?? '', {}, true);
        trace({ protocol: 'saml', connection: slug, step: 'saml.logout.idp', direction: 'in', level: 'success', summary: `IdP-initiated logout for ${result.profile.nameID}: session cleared, sending LogoutResponse`, payload: { logoutRequest: decoded, responseUrl } });
        return req.session.save(() => res.redirect(responseUrl));
      }
      trace({ protocol: 'saml', connection: slug, step: 'saml.logout.response', direction: 'in', level: 'success', summary: 'LogoutResponse received and verified - single logout complete', payload: { logoutResponse: decoded } });
      return req.session.save(() => res.redirect(ui(slug, '&status=logged-out-idp')));
    } catch (e: any) {
      removeIdentity(req, key);
      trace({
        protocol: 'saml',
        connection: slug,
        step: isRequest ? 'saml.logout.idp' : 'saml.logout.response',
        direction: 'in',
        level: 'warn',
        summary: `${isRequest ? 'LogoutRequest' : 'LogoutResponse'} received but could not be verified (${e.message}). Local session cleared anyway.`,
        payload: { message: decoded, error: e.message, note: 'Unsigned logout messages cannot be trusted; an SP should still end its local session when the user asked to log out.' },
      });
      return req.session.save(() => res.redirect(ui(slug, '&status=logged-out-idp')));
    }
  };
  r.get('/saml/:slug/slo', slo);
  r.post('/saml/:slug/slo', slo);

  // ---------------------------------------------------------------- APIs for the UI
  r.get('/api/saml/:slug/sp-info', (req: Request, res: Response) => {
    const conn = samlConn(String(req.params.slug));
    const { signing, encryption } = spCerts(conn.slug);
    res.json({ entityId: conn.config.spEntityId, ...spUrls(conn.slug), signing: certInfo(signing.certPem), encryption: certInfo(encryption.certPem), resolved: resolveSaml(conn) });
  });

  r.get('/api/saml/:slug/cert/:purpose', (req: Request, res: Response) => {
    const conn = samlConn(String(req.params.slug));
    const certs = spCerts(conn.slug);
    const c = req.params.purpose === 'encryption' ? certs.encryption : certs.signing;
    res.attachment(`trustbench-${conn.slug}-${req.params.purpose === 'encryption' ? 'encryption' : 'signing'}.cer`).type('application/x-pem-file').send(c.certPem);
  });

  r.post('/api/saml/:slug/import-metadata', express.json({ limit: '2mb' }), async (req: Request, res: Response) => {
    try {
      const out = await importSamlMetadata(String(req.params.slug), { xml: req.body?.xml, url: req.body?.url });
      res.json({ ok: true, ...out });
    } catch (e: any) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  });

  return r;
}

/** Imports IdP metadata (signing certificates, SSO/SLO URLs, entity ID) into a SAML connection. */
export async function importSamlMetadata(slug: string, input: { xml?: string; url?: string } = {}, fetchImpl: typeof fetch = fetch) {
  const conn = samlConn(slug) as Connection<SamlConnConfig>;
  const resolved = resolveSaml(conn);
  try {
    let xml = typeof input.xml === 'string' && input.xml.trim() ? String(input.xml) : '';
    const url = String(input.url || resolved.metadataUrl || '');
    if (!xml) {
      if (!/^https?:\/\//.test(url)) throw new Error('Provide a metadata URL (http/https) or paste the metadata XML.');
      const resp = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) throw new Error(`Metadata URL returned HTTP ${resp.status}`);
      xml = await resp.text();
    }
    const md = parseIdpMetadata(xml);
    const back = conn.config.backchannelOrigin;
    const front = conn.config.baseUrl;
    const fix = (u?: string) => (u && back && front && u.startsWith(back) ? front + u.slice(back.length) : u);
    const updated = updateConfig(slug, {
      idpCert: md.certificates.map((c) => c.pem).join('\n'),
      entryPoint: fix(md.ssoUrl),
      logoutUrl: fix(md.sloUrl) ?? fix(md.ssoUrl),
      idpIssuer: fix(md.entityId),
      metadataUrl: url || conn.config.metadataUrl,
    });
    trace({ protocol: 'saml', connection: slug, step: 'saml.metadata.import', level: 'success', summary: `Imported IdP metadata: ${md.entityId} (${md.certificates.length} signing certificate${md.certificates.length === 1 ? '' : 's'})`, payload: { url, ...md, certificates: md.certificates.map(({ pem: _p, ...rest }) => rest) } });
    return { metadata: { ...md, certificates: md.certificates.map(({ pem: _p, ...rest }) => rest) }, config: updated.config };
  } catch (e: any) {
    trace({ protocol: 'saml', connection: slug, step: 'saml.metadata.import', level: 'error', summary: `Metadata import failed: ${e.message}` });
    throw Object.assign(e, { status: e.status ?? 400 });
  }
}

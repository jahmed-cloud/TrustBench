import { SAML, InMemoryCacheProvider } from '@node-saml/node-saml';
import { cfg } from '../config.ts';
import { certInfo, getOrCreateCert, splitPems } from '../certs.ts';
import { resolveSaml, type Connection } from '../connections.ts';
import { getDrills } from '../drills.ts';
import type { SamlConnConfig } from '../providers/types.ts';

const requestCaches = new Map<string, InMemoryCacheProvider>();

export function resetSamlState() {
  requestCaches.clear();
}

function cacheFor(slug: string) {
  let c = requestCaches.get(slug);
  if (!c) requestCaches.set(slug, (c = new InMemoryCacheProvider({ keyExpirationPeriodMs: 15 * 60_000 })));
  return c;
}

export function spCerts(slug: string) {
  const signing = getOrCreateCert(`saml-signing:${slug}`, 'saml-signing', `trustbench-${slug}-sp-signing`);
  const encryption = getOrCreateCert(`saml-encryption:${slug}`, 'saml-encryption', `trustbench-${slug}-sp-encryption`);
  return { signing, encryption };
}

export function spUrls(slug: string) {
  const base = cfg().publicBaseUrl;
  return { acs: `${base}/saml/${slug}/acs`, slo: `${base}/saml/${slug}/slo`, metadata: `${base}/saml/${slug}/metadata`, login: `${base}/saml/${slug}/login` };
}

export type BuildOpts = { forceAuthn?: boolean; passive?: boolean; nameIdFormat?: string; signRequests?: boolean; requireIdpCert?: boolean };

export function buildSaml(conn: Connection<SamlConnConfig>, opts: BuildOpts = {}) {
  const conf = resolveSaml(conn);
  const drills = getDrills(conn.slug);
  const urls = spUrls(conn.slug);
  const { signing, encryption } = spCerts(conn.slug);
  let idpCerts = splitPems(conf.idpCert);
  if (!idpCerts.length) {
    if (opts.requireIdpCert !== false) throw Object.assign(new Error('No IdP signing certificate configured - use "Import metadata" on the SAML page first.'), { status: 400 });
    idpCerts = [signing.certPem]; // placeholder so metadata can be generated before the IdP is set up
  }
  if (drills.samlWrongIdpCert) idpCerts = [getOrCreateCert('saml-wrong-idp:drill', 'drill', 'not-your-idp').certPem];
  const sign = opts.signRequests ?? conf.signAuthnRequest;
  const nameIdFormat = opts.nameIdFormat ?? conf.nameIdFormat;
  const saml = new SAML({
    callbackUrl: urls.acs,
    entryPoint: conf.entryPoint,
    issuer: conf.spEntityId,
    audience: drills.samlWrongAudience ? `${conf.spEntityId}:wrong-audience-drill` : conf.spEntityId,
    idpCert: idpCerts,
    idpIssuer: conf.idpIssuer || undefined,
    privateKey: sign ? signing.keyPem : undefined,
    publicCert: signing.certPem,
    decryptionPvk: encryption.keyPem,
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    identifierFormat: nameIdFormat ? nameIdFormat : null,
    wantAssertionsSigned: conf.wantAssertionsSigned,
    wantAuthnResponseSigned: conf.wantAuthnResponseSigned,
    acceptedClockSkewMs: (conf.clockSkewSec ?? 120) * 1000,
    disableRequestedAuthnContext: drills.samlRequestPasswordContext ? false : conf.disableRequestedAuthnContext,
    forceAuthn: !!opts.forceAuthn,
    passive: !!opts.passive,
    validateInResponseTo: (conf.allowIdpInitiated ? 'ifPresent' : 'always') as any,
    requestIdExpirationPeriodMs: 15 * 60_000,
    cacheProvider: cacheFor(conn.slug),
    logoutUrl: conf.logoutUrl || conf.entryPoint || '',
    logoutCallbackUrl: urls.slo,
  });
  const expectations = {
    acsUrl: urls.acs,
    spEntityId: conf.spEntityId,
    idpIssuer: conf.idpIssuer,
    idpThumbprints: splitPems(conf.idpCert).map((p) => {
      try {
        return certInfo(p).thumbprint;
      } catch {
        return 'invalid';
      }
    }),
    clockSkewSec: conf.clockSkewSec ?? 120,
    expectInResponseTo: !conf.allowIdpInitiated,
  };
  return { saml, conf, drills, urls, signing, encryption, expectations };
}

/** node-saml error message -> what it usually means in practice. */
export function explainSamlError(message: string): string | undefined {
  const m = message.toLowerCase();
  if (m.includes('audience')) return 'The <Audience> in the assertion is not this SP Entity ID. In Entra, the Identifier (Entity ID) in Basic SAML Configuration must equal the lab SP Entity ID exactly.';
  if (m.includes('invalid signature') || m.includes('signature')) return 'The signature does not verify with the configured IdP certificate. Re-import the IdP metadata (certificate rollover?) or check which element Entra signs (Signing Option: response / assertion).';
  if (m.includes('subject confirmation')) return 'No SubjectConfirmation passed: its Recipient must equal the ACS URL and NotOnOrAfter must be in the future (expired / replayed response, or clock skew).';
  if (m.includes('expired') || m.includes('not yet valid') || m.includes('notonorafter') || m.includes('notbefore')) return 'Time validation failed: the assertion is outside its validity window (clock skew between IdP and SP, or a replayed/old response).';
  if (m.includes('inresponseto')) return 'InResponseTo does not match an AuthnRequest this SP sent (lab restarted, request older than 15 min, or IdP-initiated SSO while "Allow IdP-initiated" is off).';
  if (m.includes('issuer')) return 'The Issuer is not the expected IdP Entity ID (wrong tenant, or the connection points at another IdP).';
  if (m.includes('status')) return 'The IdP returned a non-Success status. Read the StatusCode / StatusMessage in the response.';
  if (m.includes('decrypt')) return 'Could not decrypt the EncryptedAssertion: the IdP used a different encryption certificate than the lab SP encryption certificate.';
  return undefined;
}

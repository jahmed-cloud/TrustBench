// Structural inspection of SAML messages (independent of validation) so learners can SEE what the IdP sent,
// plus a diagnostic checklist that explains the most common reasons a response is rejected.
import { DOMParser } from '@xmldom/xmldom';
import xpath from 'xpath';
import { inflateRawSync } from 'node:zlib';
import xmlFormatterModule from 'xml-formatter';

// xml-formatter is CommonJS with a default export; normalise for Node ESM interop.
const formatXml: (xml: string, opts?: Record<string, unknown>) => string = (xmlFormatterModule as any).default ?? xmlFormatterModule;
import { certInfo, toPem } from '../certs.ts';

const sel = (expr: string, node: any): any[] => xpath.select(expr, node) as any[];
const one = (expr: string, node: any): any => sel(expr, node)[0];
const text = (n: any) => (n ? String(n.textContent ?? '').trim() : undefined);
const attr = (n: any, a: string) => (n?.getAttribute?.(a) || undefined) as string | undefined;
const ln = (name: string) => `*[local-name()='${name}']`;

export function parseXml(xml: string) {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (level: string, msg: string) => { if (level !== 'warning') errors.push(msg); } } as any).parseFromString(xml, 'text/xml');
  if (errors.length || !doc?.documentElement) throw new Error(`Invalid XML: ${errors[0] ?? 'no root element'}`);
  return doc;
}

export function pretty(xml: string) {
  try {
    return formatXml(xml, { indentation: '  ', collapseContent: true, lineSeparator: '\n' });
  } catch {
    return xml;
  }
}

function signatureInfo(node: any) {
  const sig = one(`./${ln('Signature')}`, node);
  if (!sig) return { signed: false };
  const certs = sel(`.//${ln('X509Certificate')}`, sig).map((c) => {
    try {
      return certInfo(toPem(text(c)!));
    } catch {
      return { error: 'unparseable certificate' };
    }
  });
  return {
    signed: true,
    signatureAlgorithm: attr(one(`.//${ln('SignatureMethod')}`, sig), 'Algorithm'),
    digestAlgorithm: attr(one(`.//${ln('DigestMethod')}`, sig), 'Algorithm'),
    referenceUri: attr(one(`.//${ln('Reference')}`, sig), 'URI'),
    embeddedCertificates: certs,
  };
}

function inspectAssertion(a: any) {
  const subject = one(`./${ln('Subject')}`, a);
  const nameId = subject ? one(`./${ln('NameID')}`, subject) : undefined;
  const scd = subject ? one(`.//${ln('SubjectConfirmationData')}`, subject) : undefined;
  const cond = one(`./${ln('Conditions')}`, a);
  const authn = one(`./${ln('AuthnStatement')}`, a);
  const attributes = sel(`./${ln('AttributeStatement')}/${ln('Attribute')}`, a).map((at) => ({
    name: attr(at, 'Name')!,
    friendlyName: attr(at, 'FriendlyName'),
    values: sel(`./${ln('AttributeValue')}`, at).map((v) => text(v) ?? ''),
  }));
  return {
    id: attr(a, 'ID'),
    issueInstant: attr(a, 'IssueInstant'),
    issuer: text(one(`./${ln('Issuer')}`, a)),
    signature: signatureInfo(a),
    subject: {
      nameId: text(nameId),
      format: attr(nameId, 'Format'),
      confirmation: {
        method: attr(subject ? one(`./${ln('SubjectConfirmation')}`, subject) : undefined, 'Method'),
        recipient: attr(scd, 'Recipient'),
        notOnOrAfter: attr(scd, 'NotOnOrAfter'),
        inResponseTo: attr(scd, 'InResponseTo'),
      },
    },
    conditions: {
      notBefore: attr(cond, 'NotBefore'),
      notOnOrAfter: attr(cond, 'NotOnOrAfter'),
      audiences: cond ? sel(`.//${ln('Audience')}`, cond).map((x) => text(x)!) : [],
    },
    authn: {
      authnInstant: attr(authn, 'AuthnInstant'),
      sessionIndex: attr(authn, 'SessionIndex'),
      sessionNotOnOrAfter: attr(authn, 'SessionNotOnOrAfter'),
      authnContextClassRef: text(authn ? one(`.//${ln('AuthnContextClassRef')}`, authn) : undefined),
    },
    attributes,
  };
}

export type Inspection = ReturnType<typeof inspectSamlXml>;

export function inspectSamlXml(xml: string) {
  const doc = parseXml(xml);
  const root: any = doc.documentElement;
  const type = root.localName as string;
  const base = {
    type,
    id: attr(root, 'ID'),
    issueInstant: attr(root, 'IssueInstant'),
    destination: attr(root, 'Destination'),
    inResponseTo: attr(root, 'InResponseTo'),
    issuer: text(one(`./${ln('Issuer')}`, root)),
    prettyXml: pretty(xml),
  };
  if (type === 'Response' || type === 'LogoutResponse') {
    const statusCode = one(`./${ln('Status')}/${ln('StatusCode')}`, root);
    const sub = statusCode ? one(`./${ln('StatusCode')}`, statusCode) : undefined;
    const assertion = one(`./${ln('Assertion')}`, root);
    return {
      ...base,
      status: { code: attr(statusCode, 'Value'), subCode: attr(sub, 'Value'), message: text(one(`./${ln('Status')}/${ln('StatusMessage')}`, root)) },
      signature: signatureInfo(root),
      encryptedAssertion: !!one(`./${ln('EncryptedAssertion')}`, root),
      assertion: assertion ? inspectAssertion(assertion) : undefined,
    };
  }
  if (type === 'Assertion') return { ...base, assertion: inspectAssertion(root) };
  if (type === 'AuthnRequest') {
    const policy = one(`./${ln('NameIDPolicy')}`, root);
    const rac = one(`./${ln('RequestedAuthnContext')}`, root);
    return {
      ...base,
      acsUrl: attr(root, 'AssertionConsumerServiceURL'),
      protocolBinding: attr(root, 'ProtocolBinding'),
      forceAuthn: attr(root, 'ForceAuthn'),
      isPassive: attr(root, 'IsPassive'),
      nameIdPolicy: policy ? { format: attr(policy, 'Format'), allowCreate: attr(policy, 'AllowCreate') } : undefined,
      requestedAuthnContext: rac ? { comparison: attr(rac, 'Comparison'), classRefs: sel(`./${ln('AuthnContextClassRef')}`, rac).map((x) => text(x)) } : undefined,
      signature: signatureInfo(root),
    };
  }
  if (type === 'LogoutRequest') {
    return {
      ...base,
      nameId: text(one(`./${ln('NameID')}`, root)),
      sessionIndex: text(one(`./${ln('SessionIndex')}`, root)),
      signature: signatureInfo(root),
    };
  }
  if (type === 'EntityDescriptor' || type === 'EntitiesDescriptor') return { ...base, entityId: attr(root, 'entityID') };
  return base;
}

export type Check = { id: string; label: string; status: 'pass' | 'fail' | 'warn' | 'info'; detail: string };

export function diagnoseResponse(
  insp: any,
  exp: { acsUrl: string; spEntityId: string; idpIssuer?: string; idpThumbprints: string[]; clockSkewSec: number; expectInResponseTo: boolean },
): Check[] {
  const checks: Check[] = [];
  const now = Date.now();
  const skew = exp.clockSkewSec * 1000;
  const add = (id: string, label: string, status: Check['status'], detail: string) => checks.push({ id, label, status, detail });
  const success = insp.status?.code?.endsWith(':Success');
  add('status', 'Status is Success', success ? 'pass' : 'fail', insp.status?.code ? `${insp.status.code}${insp.status.subCode ? ' / ' + insp.status.subCode : ''}${insp.status.message ? ' - ' + insp.status.message : ''}` : 'No status');
  if (insp.destination) add('destination', 'Destination = this ACS URL', insp.destination === exp.acsUrl ? 'pass' : 'fail', `Response Destination ${insp.destination}; expected ${exp.acsUrl}`);
  if (exp.idpIssuer) add('issuer', 'Issuer = expected IdP', insp.issuer === exp.idpIssuer || insp.assertion?.issuer === exp.idpIssuer ? 'pass' : 'fail', `Issuer ${insp.assertion?.issuer ?? insp.issuer}; expected ${exp.idpIssuer}`);
  if (insp.encryptedAssertion && !insp.assertion) add('encrypted', 'Assertion is encrypted', 'info', 'EncryptedAssertion present - decrypted with the SP encryption key during validation.');
  const a = insp.assertion;
  const signed = insp.signature?.signed || a?.signature?.signed;
  add('signature', 'Response or assertion is signed', signed ? 'pass' : 'fail', `Response signed: ${!!insp.signature?.signed}; assertion signed: ${!!a?.signature?.signed}`);
  const alg = a?.signature?.signatureAlgorithm ?? insp.signature?.signatureAlgorithm;
  if (alg) add('sigalg', 'Signature algorithm', /sha1/i.test(alg) ? 'warn' : 'pass', /sha1/i.test(alg) ? `${alg} - SHA-1 is deprecated; set SHA-256 in the IdP signing options.` : alg);
  const embedded = [...(insp.signature?.embeddedCertificates ?? []), ...(a?.signature?.embeddedCertificates ?? [])].map((c: any) => c.thumbprint).filter(Boolean);
  if (embedded.length && exp.idpThumbprints.length) {
    const match = embedded.some((t: string) => exp.idpThumbprints.includes(t));
    add('cert', 'Signing certificate matches the configured IdP certificate', match ? 'pass' : 'fail', `Embedded ${embedded.join(', ')}; configured ${exp.idpThumbprints.join(', ')}${match ? '' : ' - re-import metadata after a certificate rollover.'}`);
  }
  if (a) {
    const aud = a.conditions.audiences as string[];
    add('audience', 'Audience = SP Entity ID', aud.includes(exp.spEntityId) ? 'pass' : 'fail', `Audience ${aud.join(', ') || '(none)'}; expected ${exp.spEntityId}`);
    const nb = a.conditions.notBefore ? Date.parse(a.conditions.notBefore) : undefined;
    const noa = a.conditions.notOnOrAfter ? Date.parse(a.conditions.notOnOrAfter) : undefined;
    if (nb) add('notBefore', 'NotBefore is not in the future', nb - skew <= now ? 'pass' : 'fail', `NotBefore ${a.conditions.notBefore} (now ${new Date(now).toISOString()}, skew ±${exp.clockSkewSec}s)`);
    if (noa) add('notOnOrAfter', 'Assertion not expired', noa + skew > now ? 'pass' : 'fail', `NotOnOrAfter ${a.conditions.notOnOrAfter}`);
    const rcpt = a.subject.confirmation.recipient;
    if (rcpt) add('recipient', 'SubjectConfirmation Recipient = ACS URL', rcpt === exp.acsUrl ? 'pass' : 'fail', `Recipient ${rcpt}`);
    const irt = insp.inResponseTo ?? a.subject.confirmation.inResponseTo;
    add('inResponseTo', 'SP- or IdP-initiated', 'info', irt ? `SP-initiated (InResponseTo ${irt})` : 'IdP-initiated (no InResponseTo) - only accepted when "Allow IdP-initiated SSO" is on.');
    add('nameid', 'NameID', a.subject.nameId ? 'pass' : 'warn', `${a.subject.nameId ?? '(none)'} [${a.subject.format ?? 'no format'}]`);
  }
  return checks;
}

/** Decodes SAMLRequest / SAMLResponse values from any binding (Redirect = deflate+base64, POST = base64) or a full URL. */
export function decodeSamlMessage(input: string): { binding: string; xml: string; relayState?: string } {
  let value = input.trim();
  let relayState: string | undefined;
  if (/^https?:\/\//i.test(value) || value.includes('SAMLRequest=') || value.includes('SAMLResponse=')) {
    const qs = value.includes('?') ? value.slice(value.indexOf('?') + 1) : value;
    const params = new URLSearchParams(qs);
    value = params.get('SAMLRequest') ?? params.get('SAMLResponse') ?? value;
    relayState = params.get('RelayState') ?? undefined;
  }
  if (value.startsWith('<')) return { binding: 'raw XML', xml: value, relayState };
  if (/%[0-9A-F]{2}/i.test(value)) value = decodeURIComponent(value);
  const buf = Buffer.from(value.replace(/\s+/g, ''), 'base64');
  const asText = buf.toString('utf8');
  if (asText.trimStart().startsWith('<')) return { binding: 'HTTP-POST (base64)', xml: asText, relayState };
  try {
    return { binding: 'HTTP-Redirect (deflate + base64)', xml: inflateRawSync(buf).toString('utf8'), relayState };
  } catch {
    throw new Error('Could not decode: not XML, base64 XML or deflated base64 XML.');
  }
}

/** Parses IdP metadata into the values the SP needs. */
export function parseIdpMetadata(xml: string) {
  const doc = parseXml(xml);
  const ed: any = one(`//${ln('EntityDescriptor')}`, doc);
  if (!ed) throw new Error('No EntityDescriptor found');
  const idp = one(`./${ln('IDPSSODescriptor')}`, ed);
  if (!idp) throw new Error('No IDPSSODescriptor - is this IdP metadata?');
  const sso = sel(`./${ln('SingleSignOnService')}`, idp);
  const slo = sel(`./${ln('SingleLogoutService')}`, idp);
  const redirect = (list: any[]) => attr(list.find((s) => /HTTP-Redirect/.test(attr(s, 'Binding') ?? '')) ?? list[0], 'Location');
  const signingCerts = sel(`./${ln('KeyDescriptor')}`, idp)
    .filter((k) => !attr(k, 'use') || attr(k, 'use') === 'signing')
    .map((k) => text(one(`.//${ln('X509Certificate')}`, k)))
    .filter(Boolean)
    .map((b64) => toPem(b64!));
  const unique = [...new Set(signingCerts)];
  return {
    entityId: attr(ed, 'entityID')!,
    ssoUrl: redirect(sso),
    sloUrl: slo.length ? redirect(slo) : undefined,
    certificates: unique.map((pem) => ({ pem, ...certInfo(pem) })),
    nameIdFormats: sel(`./${ln('NameIDFormat')}`, idp).map((n) => text(n)),
  };
}

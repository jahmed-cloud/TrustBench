import { beforeAll, describe, expect, it } from 'vitest';
import { SignedXml } from 'xml-crypto';
import { setupTestEnv } from './helpers.ts';
import { generateSelfSigned } from '../src/certs.ts';
import { saveConnection, type Connection } from '../src/connections.ts';
import { setDrills } from '../src/drills.ts';
import { buildSaml, explainSamlError } from '../src/saml/sp.ts';
import { decodeSamlMessage, diagnoseResponse, inspectSamlXml, parseIdpMetadata } from '../src/saml/inspect.ts';
import type { SamlConnConfig } from '../src/providers/types.ts';

const IDP = 'https://idp.example.test/realm';
const ACS = 'http://localhost:3999/saml/unit-saml/acs';
const SP = 'urn:trustbench:sp:unit-saml';

let idp: ReturnType<typeof generateSelfSigned>;
let conn: Connection<SamlConnConfig>;

function responseXml(opts: { audience?: string; notOnOrAfter?: Date; role?: string } = {}) {
  const now = new Date();
  const later = opts.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000);
  const iso = (d: Date) => d.toISOString();
  return `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_resp1" Version="2.0" IssueInstant="${iso(now)}" Destination="${ACS}">
<saml:Issuer>${IDP}</saml:Issuer>
<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>
<saml:Assertion ID="_assert1" Version="2.0" IssueInstant="${iso(now)}">
<saml:Issuer>${IDP}</saml:Issuer>
<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">alex@contoso.example</saml:NameID>
<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${iso(later)}" Recipient="${ACS}"/></saml:SubjectConfirmation></saml:Subject>
<saml:Conditions NotBefore="${iso(new Date(now.getTime() - 60_000))}" NotOnOrAfter="${iso(later)}"><saml:AudienceRestriction><saml:Audience>${opts.audience ?? SP}</saml:Audience></saml:AudienceRestriction></saml:Conditions>
<saml:AuthnStatement AuthnInstant="${iso(now)}" SessionIndex="_session1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>
<saml:AttributeStatement><saml:Attribute Name="Role"><saml:AttributeValue>${opts.role ?? 'Lab.Viewer'}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>
</saml:Assertion></samlp:Response>`;
}

function sign(xml: string) {
  const sig = new SignedXml({
    privateKey: idp.keyPem,
    publicCert: idp.certPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  });
  sig.addReference({
    xpath: "//*[local-name(.)='Assertion']",
    digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256',
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'],
  });
  sig.computeSignature(xml, { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } });
  return sig.getSignedXml();
}

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('SAML SP validation', () => {
  beforeAll(() => {
    setupTestEnv();
    idp = generateSelfSigned('unit-test-idp');
    conn = saveConnection({
      slug: 'unit-saml',
      provider: 'generic',
      protocol: 'saml',
      name: 'unit',
      config: { spEntityId: SP, entryPoint: `${IDP}/sso`, idpIssuer: IDP, idpCert: idp.certPem, roleAttribute: 'Role', allowIdpInitiated: true, wantAssertionsSigned: true },
    }) as Connection<SamlConnConfig>;
  });

  it('accepts a correctly signed IdP-initiated response', async () => {
    const { saml } = buildSaml(conn);
    const { profile } = await saml.validatePostResponseAsync({ SAMLResponse: b64(sign(responseXml())) });
    expect(profile?.nameID).toBe('alex@contoso.example');
    expect(profile?.sessionIndex).toBe('_session1');
  });

  it('rejects the wrong audience and explains it', async () => {
    const { saml } = buildSaml(conn);
    await expect(saml.validatePostResponseAsync({ SAMLResponse: b64(sign(responseXml({ audience: 'urn:someone-else' }))) })).rejects.toThrow(/audience/i);
    expect(explainSamlError('SAML assertion audience mismatch')).toMatch(/Identifier/);
  });

  it('rejects an expired assertion', async () => {
    const { saml } = buildSaml(conn);
    const xml = sign(responseXml({ notOnOrAfter: new Date(Date.now() - 10 * 60_000) }));
    await expect(saml.validatePostResponseAsync({ SAMLResponse: b64(xml) })).rejects.toThrow(/expired|NotOnOrAfter|clock|subject confirmation/i);
    expect(explainSamlError('No valid subject confirmation found')).toMatch(/NotOnOrAfter/);
  });

  it('rejects a tampered assertion (role changed after signing)', async () => {
    const { saml } = buildSaml(conn);
    const tampered = sign(responseXml()).replace('Lab.Viewer', 'Lab.Admin');
    await expect(saml.validatePostResponseAsync({ SAMLResponse: b64(tampered) })).rejects.toThrow(/signature/i);
  });

  it('rejects when the wrong IdP certificate is trusted (drill)', async () => {
    setDrills('unit-saml', { samlWrongIdpCert: true });
    const { saml } = buildSaml(conn);
    await expect(saml.validatePostResponseAsync({ SAMLResponse: b64(sign(responseXml())) })).rejects.toThrow(/signature/i);
    setDrills('unit-saml', {});
  });

  it('inspects and diagnoses a response', () => {
    const insp: any = inspectSamlXml(sign(responseXml({ audience: 'urn:wrong' })));
    expect(insp.type).toBe('Response');
    expect(insp.assertion.signature.signed).toBe(true);
    expect(insp.assertion.attributes[0]).toEqual({ name: 'Role', friendlyName: undefined, values: ['Lab.Viewer'] });
    const { expectations } = buildSaml(conn);
    const checks = diagnoseResponse(insp, expectations);
    expect(checks.find((c) => c.id === 'audience')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'cert')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'destination')?.status).toBe('pass');
  });

  it('builds a decodable AuthnRequest and metadata', async () => {
    const { saml, signing, encryption } = buildSaml(conn, { signRequests: true });
    const url = await saml.getAuthorizeUrlAsync('', undefined, {});
    const decoded = decodeSamlMessage(url);
    expect(decoded.binding).toContain('Redirect');
    const req: any = inspectSamlXml(decoded.xml);
    expect(req.type).toBe('AuthnRequest');
    expect(req.acsUrl).toBe(ACS);
    const md = saml.generateServiceProviderMetadata(encryption.certPem, signing.certPem);
    expect(md).toContain(SP);
    expect(md).toContain('AssertionConsumerService');
  });

  it('parses IdP metadata', () => {
    const certB64 = idp.certPem.replace(/-----[^-]+-----|\s/g, '');
    const xml = `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${IDP}"><IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
      <KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${certB64}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>
      <SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${IDP}/slo"/>
      <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${IDP}/sso-post"/>
      <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${IDP}/sso"/></IDPSSODescriptor></EntityDescriptor>`;
    const md = parseIdpMetadata(xml);
    expect(md.entityId).toBe(IDP);
    expect(md.ssoUrl).toBe(`${IDP}/sso`);
    expect(md.sloUrl).toBe(`${IDP}/slo`);
    expect(md.certificates[0]!.thumbprint).toBe(idp.thumbprint);
  });
});

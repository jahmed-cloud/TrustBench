// Self-signed certificates for the lab: SAML SP signing / encryption and OIDC client credentials (private_key_jwt).
import { createHash, generateKeyPairSync, X509Certificate, randomBytes } from 'node:crypto';
import forge from 'node-forge';
import { getDb, nowIso } from './db.ts';

export type StoredCert = { id: string; purpose: string; certPem: string; keyPem: string; thumbprint: string; notAfter: string; createdAt: string };

export function generateSelfSigned(commonName: string, years = 2) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = '01' + randomBytes(8).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + years * 365 * 24 * 3600_000);
  const attrs = [{ name: 'commonName', value: commonName }, { name: 'organizationName', value: 'TrustBench' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, dataEncipherment: true },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey, forge.md.sha256.create());
  const certPem = forge.pki.certificateToPem(cert);
  return { certPem, keyPem: privateKey, ...certInfo(certPem) };
}

export function certInfo(certPem: string) {
  const x = new X509Certificate(certPem);
  const sha1 = createHash('sha1').update(x.raw).digest();
  return {
    thumbprint: sha1.toString('hex').toUpperCase(),
    x5t: sha1.toString('base64url'),
    sha256Thumbprint: createHash('sha256').update(x.raw).digest('hex').toUpperCase(),
    subject: x.subject,
    issuer: x.issuer,
    notBefore: new Date(x.validFrom).toISOString(),
    notAfter: new Date(x.validTo).toISOString(),
    serialNumber: x.serialNumber,
  };
}

/** Accepts a PEM or a bare base64 DER certificate (as found in SAML metadata) and returns PEM. */
export function toPem(certOrB64: string): string {
  const trimmed = certOrB64.trim();
  if (trimmed.includes('BEGIN CERTIFICATE')) return trimmed.replace(/\r/g, '') + (trimmed.endsWith('\n') ? '' : '\n');
  const b64 = trimmed.replace(/\s+/g, '');
  return `-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g)?.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/** Splits a text blob containing one or more PEM certificates. */
export function splitPems(text: string | undefined): string[] {
  if (!text) return [];
  const pems = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  if (pems) return pems.map((p) => toPem(p));
  return text.trim() ? [toPem(text)] : [];
}

function row(r: any): StoredCert {
  return { id: r.id, purpose: r.purpose, certPem: r.cert_pem, keyPem: r.key_pem, thumbprint: r.thumbprint, notAfter: r.not_after, createdAt: r.created_at };
}

export function getCert(id: string): StoredCert | undefined {
  const r = getDb().prepare('SELECT * FROM certs WHERE id = ?').get(id);
  return r ? row(r) : undefined;
}

export function createCert(id: string, purpose: string, commonName: string): StoredCert {
  const g = generateSelfSigned(commonName);
  getDb()
    .prepare('INSERT OR REPLACE INTO certs (id, purpose, cert_pem, key_pem, thumbprint, not_after, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, purpose, g.certPem, g.keyPem, g.thumbprint, g.notAfter, nowIso());
  return getCert(id)!;
}

export function getOrCreateCert(id: string, purpose: string, commonName: string): StoredCert {
  return getCert(id) ?? createCert(id, purpose, commonName);
}

export function deleteCertsFor(slug: string) {
  getDb().prepare('DELETE FROM certs WHERE id LIKE ?').run(`%:${slug}`);
}

import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from 'jose';
import { explainClaims } from '../dictionaries/claims.ts';

export function safeDecodeJwt(token: string | undefined | null) {
  if (!token) return null;
  try {
    return { header: decodeProtectedHeader(token) as Record<string, unknown>, claims: decodeJwt(token) as Record<string, unknown> };
  } catch {
    return null;
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export async function inspectJwt(token: string, opts: { validate?: boolean; jwksUri?: string; audience?: string } = {}) {
  const parts = token.trim().split('.');
  if (parts.length !== 3) throw Object.assign(new Error(parts.length === 5 ? 'This is a JWE (encrypted token) - it cannot be decoded without the key.' : 'Not a JWT (expected header.payload.signature)'), { status: 400 });
  const decoded = safeDecodeJwt(token.trim());
  if (!decoded) throw Object.assign(new Error('Header or payload is not valid base64url JSON'), { status: 400 });
  const { header, claims } = decoded;
  const notes: string[] = [];
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp === 'number') notes.push(claims.exp < now ? `Expired ${Math.round((now - claims.exp) / 60)} min ago.` : `Valid for another ${Math.round((claims.exp - now) / 60)} min.`);
  if (header.nonce) notes.push('The header contains "nonce": this is a Microsoft Graph access token. Only Graph can validate it - your API must never accept Graph tokens.');
  if (header.alg === 'none') notes.push('alg=none: unsigned token - must be rejected.');
  const aud = ([] as unknown[]).concat(claims.aud ?? []);
  if (claims.nonce && !claims.scp && !claims.roles) notes.push('Looks like an ID token (has nonce, no scp/roles). ID tokens prove authentication to the CLIENT; never send them to APIs.');
  if (claims.scp) notes.push(`Delegated access token (scp = ${claims.scp}).`);
  if (!claims.scp && Array.isArray(claims.roles) && claims.idtyp === 'app') notes.push('App-only access token (client credentials): permissions are in "roles".');

  let validation: { valid: boolean; error?: string; jwksUri?: string } | undefined;
  if (opts.validate) {
    let jwksUri = opts.jwksUri;
    const iss = String(claims.iss ?? '');
    const tenant = iss.match(/(?:login\.microsoftonline\.com|sts\.windows\.net)\/([0-9a-f-]{36})/i)?.[1];
    if (!jwksUri && tenant) jwksUri = `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`;
    if (!jwksUri && iss.startsWith('http')) {
      try {
        const meta = (await (await fetch(`${iss.replace(/\/$/, '')}/.well-known/openid-configuration`)).json()) as { jwks_uri?: string };
        jwksUri = meta.jwks_uri;
      } catch {
        /* ignore */
      }
    }
    if (!jwksUri) validation = { valid: false, error: 'No JWKS URI known for this issuer - supply one.' };
    else if (header.nonce) validation = { valid: false, jwksUri, error: 'Graph tokens use a nonce in the header and cannot be validated by third parties (by design).' };
    else {
      try {
        let jwks = jwksCache.get(jwksUri);
        if (!jwks) jwksCache.set(jwksUri, (jwks = createRemoteJWKSet(new URL(jwksUri))));
        await jwtVerify(token.trim(), jwks, { audience: opts.audience || undefined, clockTolerance: 60 });
        validation = { valid: true, jwksUri };
      } catch (e: any) {
        validation = { valid: false, jwksUri, error: `${e.code ?? 'error'}: ${e.message}` };
      }
    }
  }
  return { header, claims, explained: explainClaims(claims), audience: aud, notes, validation, signatureBytes: Buffer.from(parts[2], 'base64url').length };
}

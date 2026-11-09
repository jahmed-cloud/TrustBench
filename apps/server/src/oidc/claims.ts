// Claims requests (OpenID Connect Core 1.0 §5.5), the "cp1" client capability, and claims challenges
// (Continuous Access Evaluation and Conditional Access authentication context).
// https://learn.microsoft.com/entra/identity-platform/claims-challenge

/** Declares that the client can handle claims challenges. Without it, Graph never sends one (and never issues CAE tokens). */
export const CP1 = { access_token: { xms_cc: { values: ['cp1'] } } };

/** Merges claims requests per token type: {"access_token":{"acrs":…}} + cp1 → {"access_token":{"acrs":…,"xms_cc":…}}. Throws on invalid JSON. */
export function mergeClaims(base: string | undefined, add: Record<string, Record<string, unknown>>): string {
  let obj: Record<string, Record<string, unknown>> = {};
  if (base && base.trim()) {
    const parsed = JSON.parse(base);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The claims parameter must be a JSON object.');
    obj = parsed;
  }
  for (const [tokenType, claims] of Object.entries(add)) obj[tokenType] = { ...(obj[tokenType] ?? {}), ...claims };
  return JSON.stringify(obj);
}

export type ClaimsChallenge = { error?: string; errorDescription?: string; authorizationUri?: string; realm?: string; claims?: string; claimsBase64?: string };

/**
 * Parses a claims challenge from WWW-Authenticate, for example
 * Bearer realm="", authorization_uri="https://login.microsoftonline.com/common/oauth2/authorize", error="insufficient_claims", claims="eyJ…"
 * Returns null when the header is not a Bearer challenge with an error or claims.
 */
export function parseClaimsChallenge(header: string | null | undefined): ClaimsChallenge | null {
  if (!header || !/\bbearer\b/i.test(header)) return null;
  const p: Record<string, string> = {};
  for (const m of header.matchAll(/([a-z_]+)\s*=\s*"([^"]*)"/gi)) p[m[1]!.toLowerCase()] ??= m[2]!;
  if (!p.error && !p.claims) return null;
  let claims: string | undefined;
  if (p.claims) {
    try {
      const decoded = Buffer.from(p.claims, 'base64').toString('utf8');
      JSON.parse(decoded);
      claims = decoded;
    } catch {
      claims = undefined;
    }
  }
  return { error: p.error, errorDescription: p.error_description, authorizationUri: p.authorization_uri, realm: p.realm, claims, claimsBase64: p.claims };
}

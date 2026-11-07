// "Break it" drills: deliberately misconfigure the lab SP/RP to practise troubleshooting.
import { getSetting, setSetting } from './settings.ts';

export type Drills = {
  oidcWrongRedirectUri?: boolean;
  oidcSkipPkce?: boolean;
  oidcWrongNonce?: boolean;
  samlWrongAudience?: boolean;
  samlWrongIdpCert?: boolean;
  samlRequestPasswordContext?: boolean;
};

export const DRILL_INFO: Record<keyof Drills, { protocol: 'oidc' | 'saml'; label: string; expect: string }> = {
  oidcWrongRedirectUri: { protocol: 'oidc', label: 'Send a redirect_uri that is not registered', expect: 'Entra shows AADSTS50011 (redirect URI mismatch) before any sign-in happens.' },
  oidcSkipPkce: { protocol: 'oidc', label: 'Do not send PKCE (code_challenge)', expect: 'Web apps still work (PKCE is recommended, not required); SPA-type registrations fail with AADSTS9002325.' },
  oidcWrongNonce: { protocol: 'oidc', label: 'Expect the wrong nonce when validating the ID token', expect: 'The lab rejects the ID token: nonce mismatch = possible replay/injection.' },
  samlWrongAudience: { protocol: 'saml', label: 'Expect a different SP Entity ID (audience)', expect: 'Validation fails: "SAML assertion audience mismatch". Same as an Identifier typo in Entra.' },
  samlWrongIdpCert: { protocol: 'saml', label: 'Trust the wrong IdP signing certificate', expect: 'Validation fails: invalid signature. Same symptom as an IdP certificate rollover the SP missed.' },
  samlRequestPasswordContext: { protocol: 'saml', label: 'Send RequestedAuthnContext = PasswordProtectedTransport', expect: 'Users who sign in with MFA / passwordless / Windows SSO get AADSTS75011 at Entra.' },
};

export function getDrills(slug: string): Drills {
  return getSetting<Drills>(`drills.${slug}`, {});
}

export function setDrills(slug: string, d: Drills) {
  const clean: Drills = {};
  for (const k of Object.keys(DRILL_INFO) as Array<keyof Drills>) if (d[k]) clean[k] = true;
  setSetting(`drills.${slug}`, clean);
  return clean;
}

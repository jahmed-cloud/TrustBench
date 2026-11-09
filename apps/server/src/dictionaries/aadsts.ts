// Common Microsoft Entra ID (AADSTS) error codes with lab-oriented explanations.
// Full list: https://learn.microsoft.com/entra/identity-platform/reference-error-codes

export type ErrorEntry = { code: string; title: string; cause: string; fix: string; tags: string[] };

const E = (code: string, title: string, cause: string, fix: string, tags: string[]): ErrorEntry => ({ code: `AADSTS${code}`, title, cause, fix, tags });

export const AADSTS: ErrorEntry[] = [
  E('16000', 'Select user account', 'The browser has several Entra sessions and none was selected (often with prompt=none or a login_hint mismatch).', 'Pick an account, or send login_hint / domain_hint.', ['oidc', 'saml']),
  E('28000', 'Scope contains more than one resource', 'One request asked for scopes of two different resources (e.g. User.Read and api://lab-api/Lab.Read).', 'Request one resource per token. Get the second token with the refresh token (multi-resource refresh token).', ['oauth2']),
  E('28003', 'Scope cannot be empty', 'The token request has no scope for an access token.', 'Add at least one resource scope, e.g. https://graph.microsoft.com/User.Read or api://<id>/.default.', ['oauth2']),
  E('50011', 'Redirect URI / Reply URL mismatch', 'The redirect_uri (OIDC) or the AssertionConsumerServiceURL (SAML) in the request is not registered on the application.', 'Copy the exact URL from the lab Connections page into the app registration (Authentication) or the SAML Basic configuration (Reply URL). Scheme, host, port, path and trailing slash must match.', ['oidc', 'saml']),
  E('50012', 'Authentication failed', 'Generic failure, often an invalid client assertion (wrong audience / issuer) or credentials.', 'Check the client assertion claims (aud must be the token endpoint) and that the certificate is uploaded.', ['oauth2']),
  E('50013', 'Assertion is invalid', 'The user assertion used for on-behalf-of is expired, has the wrong audience, or the signature is invalid.', 'Pass the access token issued FOR your API (aud = API app) into the OBO request, not an ID token or Graph token.', ['oauth2']),
  E('50020', 'User from external identity provider not in tenant', 'A user from another tenant / personal account tried to sign in to a single-tenant app.', 'Invite the user as a guest, or use the correct tenant-specific authority.', ['oidc', 'saml']),
  E('50034', 'User account does not exist', 'The UPN typed does not exist in this directory.', 'Check the username / tenant. Use domain_hint to send the user to the right tenant.', ['oidc', 'saml']),
  E('50053', 'Account locked or malicious IP', 'Smart lockout after too many failed attempts, or sign-in blocked from a suspicious IP.', 'Wait and retry, or unlock the account.', ['oidc', 'saml']),
  E('50055', 'Password expired', 'The user must change the password.', 'Reset/change the password.', ['oidc', 'saml']),
  E('50057', 'User account is disabled', 'accountEnabled = false on the user object.', 'Enable the user (also check SCIM deprovisioning that soft-disabled them).', ['oidc', 'saml', 'scim']),
  E('50058', 'Silent sign-in failed (no session)', 'prompt=none was sent but the user has no usable Entra session cookie.', 'Retry interactively. This is expected after an Entra sign-out or in a private window.', ['oidc']),
  E('50059', 'No tenant information', 'The /common or /organizations endpoint could not determine the tenant.', 'Use the tenant-specific authority (https://login.microsoftonline.com/<tenant-id>).', ['oidc']),
  E('50074', 'Strong authentication required', 'MFA is required by policy.', 'Complete MFA. Check Conditional Access sign-in logs.', ['oidc', 'saml']),
  E('50076', 'MFA required', 'A Conditional Access policy or per-user MFA requires multi-factor authentication for this resource.', 'Complete MFA interactively. Non-interactive flows (ROPC, refresh) cannot satisfy it.', ['oidc', 'saml', 'oauth2']),
  E('50079', 'MFA registration required', 'The user must register MFA methods.', 'Complete the registration interrupt.', ['oidc', 'saml']),
  E('50105', 'User not assigned to the application', '"Assignment required?" is Yes on the enterprise app and the user (or a group they are in) is not assigned.', 'Enterprise applications → (app) → Users and groups → Add assignment (and pick an app role). Group assignment needs Entra ID P1/P2.', ['oidc', 'saml', 'rbac']),
  E('50126', 'Invalid username or password', 'Wrong credentials.', 'Check the password; for federated users check the federation IdP.', ['oidc', 'saml']),
  E('50133', 'Session invalid (password changed)', 'The session or refresh token is invalid because the password was changed or reset.', 'Sign in again.', ['oauth2']),
  E('50146', 'App-specific signing key required', 'Custom claims mapping is configured but the app has no custom signing key.', 'Set acceptMappedClaims=true in the manifest or configure a custom signing key.', ['oidc', 'saml']),
  E('50148', 'PKCE verification failed', 'The code_verifier does not match the code_challenge sent in the authorization request.', 'Make sure the verifier stored in the session is the one that produced the challenge (one transaction per state).', ['oidc']),
  E('50173', 'Fresh auth token needed', 'The grant was revoked (password change, admin revoke, sign-in session revoked).', 'Sign in interactively again.', ['oauth2']),
  E('50194', 'App is not multi-tenant', 'A single-tenant app was used with the /common endpoint.', 'Use https://login.microsoftonline.com/<tenant-id>/ or make the app multi-tenant.', ['oidc']),
  E('53000', 'Device not compliant / not managed', 'Conditional Access requires a compliant or hybrid-joined device.', 'Use a managed device or review the CA policy.', ['oidc', 'saml']),
  E('53003', 'Blocked by Conditional Access', 'A Conditional Access policy blocked access (a Block grant control, or an authentication-flows policy such as "block device code flow").', 'Sign-in debugger → Entra sign-in logs (or the portal: Sign-in logs → Conditional Access tab) shows which policy applied. Test new policies in report-only first, and keep a break-glass account excluded.', ['oidc', 'saml', 'oauth2']),
  E('530036', 'Refresh token refused by an authentication flows policy', 'The session started with device code flow (or authentication transfer), so it is "protocol tracked": an authentication-flows Conditional Access policy now refuses its refresh token, even for other flows.', 'Expected while the policy is on: sign in again with a normal flow to get a fresh session. The sign-in log shows the policy and the original transfer method.', ['oidc', 'oauth2']),
  E('54005', 'Authorization code already redeemed', 'The same code was sent to the token endpoint twice (refresh of the callback page, double submit).', 'Start a new sign-in. Codes are single use.', ['oidc']),
  E('65001', 'Consent required', 'The user/admin has not consented to the requested permissions.', 'Grant admin consent (API permissions → Grant admin consent) or sign in with prompt=consent.', ['oidc', 'oauth2']),
  E('65004', 'User declined consent', 'The user clicked Cancel on the consent prompt.', 'Retry and accept, or have an admin consent for the tenant.', ['oidc', 'oauth2']),
  E('70000', 'Invalid grant', 'The code / refresh token / assertion is invalid, expired, or was issued for another client.', 'Restart the flow; check client ID and redirect URI used for the code.', ['oidc', 'oauth2']),
  E('70008', 'Code or refresh token expired', 'The authorization code (minutes) or refresh token lifetime elapsed.', 'Sign in again.', ['oidc', 'oauth2']),
  E('70011', 'Invalid scope', 'A requested scope does not exist or is malformed. Client credentials requires <resource>/.default.', 'Fix the scope string; for app-only tokens use e.g. api://<api-app-id>/.default.', ['oauth2']),
  E('70016', 'Authorization pending (device code)', 'Normal while polling: the user has not finished entering the device code yet.', 'Keep polling at the given interval.', ['oauth2']),
  E('70019', 'Device code expired', 'The user did not complete the device code sign-in in time.', 'Start a new device code flow.', ['oauth2']),
  E('70043', 'Token expired by sign-in frequency', 'Conditional Access sign-in frequency made the refresh token invalid.', 'Sign in interactively again.', ['oauth2']),
  E('700016', 'Application not found in tenant', 'The client_id is wrong, the app was deleted, or you are using another tenant.', 'Check the client ID and the tenant ID on the Connections page.', ['oidc', 'saml', 'oauth2']),
  E('700024', 'Client assertion not within its valid time range', 'The private_key_jwt assertion is expired or nbf/iat are in the future (clock skew).', 'Check the server clock; assertions are valid for a few minutes only.', ['oauth2']),
  E('700027', 'Client assertion signature invalid', 'The certificate used to sign the client assertion is not registered on the app (or x5t is wrong).', 'Upload the lab client certificate under Certificates & secrets → Certificates.', ['oauth2']),
  E('700054', 'id_token response type not enabled', 'Implicit/hybrid flow requested an ID token from the authorize endpoint but it is not enabled.', 'Use the authorization code flow (the lab default), or enable "ID tokens" under Authentication.', ['oidc']),
  E('700082', 'Refresh token expired due to inactivity', 'The refresh token was not used for its inactive lifetime (90 days by default).', 'Sign in again.', ['oauth2']),
  E('7000215', 'Invalid client secret', 'The client secret is wrong. A common mistake is pasting the secret ID instead of the secret value.', 'Create a new secret and copy its VALUE immediately.', ['oidc', 'oauth2']),
  E('7000218', 'client_assertion or client_secret required', 'The token request has no client credentials, and the app is not allowed to act as a public client.', 'For device code without a secret: Authentication → Allow public client flows = Yes. Otherwise send the secret/certificate.', ['oauth2']),
  E('7000222', 'Client secret expired', 'The client secret has passed its expiry date.', 'Create a new secret (and plan rotation - or use certificates / managed identities).', ['oidc', 'oauth2']),
  E('75005', 'Invalid SAML message', 'The SAML request is malformed (bad XML / encoding).', 'Decode the SAMLRequest in the Tools page and check its structure.', ['saml']),
  E('75011', 'Authentication method mismatch', 'The AuthnRequest asked for a specific RequestedAuthnContext (e.g. PasswordProtectedTransport) but the user signed in differently (MFA, passwordless, Windows SSO).', 'Turn on "Omit RequestedAuthnContext" for the connection (the lab default for Entra).', ['saml']),
  E('75016', 'Invalid NameIDPolicy', 'The AuthnRequest asked for a NameID format the app is not configured to issue.', 'Request no format, or configure the matching Unique User Identifier (Name ID) in Attributes & Claims.', ['saml']),
  E('750054', 'SAMLRequest/SAMLResponse missing', 'The SAML endpoint was called without a SAMLRequest parameter (e.g. someone opened the Entra SAML URL directly).', 'Start the flow from the SP (lab Test Login) or from My Apps.', ['saml']),
  E('76021', 'Request is not signed but the app requires it', '"Require verification certificates" is enabled on the enterprise app, but the AuthnRequest is unsigned.', 'Turn on "Sign AuthnRequests" and upload the lab SP signing certificate as a verification certificate.', ['saml']),
  E('90014', 'Required field missing', 'A required parameter is missing from the request or credential.', 'Inspect the request in the trace; compare with the protocol spec.', ['oidc', 'oauth2']),
  E('900144', 'Request body must contain a parameter', 'A token request is missing a required parameter (grant_type, code, client_id ...).', 'Inspect the token request in the trace.', ['oauth2']),
  E('900971', 'No reply address provided', 'The request has no redirect_uri and the app has none registered.', 'Register the lab redirect URI.', ['oidc']),
  E('9002325', 'PKCE required for cross-origin redemption', 'An SPA (browser) redeemed a code without PKCE.', 'SPAs must use PKCE (MSAL.js does this automatically).', ['oidc']),
  E('9002326', 'Cross-origin redemption only for SPA platform', 'A browser called the token endpoint for an app registered as "Web".', 'Register the redirect URI under the "Single-page application" platform for browser-based apps.', ['oidc']),
  E('500011', 'Resource principal not found', 'The API (resource) in the scope does not exist in this tenant (no service principal) or the URI is wrong.', 'Check the Application ID URI of the Lab API and that its enterprise app exists (admin consent creates it).', ['oauth2']),
  E('500113', 'No reply address registered', 'The application has no redirect URI / reply URL at all.', 'Add the redirect URI shown on the Connections page.', ['oidc', 'saml']),
];

export function lookupAadsts(text: string | undefined | null): ErrorEntry | undefined {
  if (!text) return undefined;
  const m = String(text).match(/AADSTS(\d+)/);
  if (!m) return undefined;
  return AADSTS.find((e) => e.code === `AADSTS${m[1]}`) ?? { code: `AADSTS${m[1]}`, title: 'Unlisted Entra error', cause: 'Not in the lab dictionary.', fix: `Look it up: https://login.microsoftonline.com/error?code=${m[1]}`, tags: [] };
}

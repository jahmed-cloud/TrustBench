// Flow designer: answers about an application → the protocol and grant to use, why, what to avoid,
// the sequence of messages, and the Entra configuration. Pure function, so it is easy to test and to read.
import express, { Router, type Request, type Response } from 'express';

export type AppType = 'web' | 'spa' | 'mobile' | 'device' | 'daemon' | 'api' | 'legacy' | 'windows';
export type Audience = 'workforce' | 'multitenant' | 'customers' | 'none';
export type Need = 'signin' | 'callApi' | 'callGraph' | 'onBehalfOf' | 'roles' | 'provisioning' | 'logout';
export type Answers = { appType: AppType; audience?: Audience; needs?: Need[]; hasBackend?: boolean; canKeepSecret?: boolean; runsInAzure?: boolean };

type Step = { from: string; to: string; label: string; note?: string };
export type Recommendation = {
  title: string;
  protocol: 'OIDC' | 'OAuth 2.0' | 'SAML 2.0' | 'Kerberos';
  grant: string;
  why: string[];
  avoid: Array<{ flow: string; reason: string }>;
  actors: string[];
  sequence: Step[];
  entra: string[];
  validate: string[];
  extras: string[];
  test: Array<{ label: string; to: string }>;
  setup?: { label: string; to: string };
};

const IMPLICIT = { flow: 'Implicit flow (response_type=token)', reason: 'Tokens travel in the URL fragment and browser history; no refresh tokens; deprecated in OAuth 2.1.' };
const ROPC = { flow: 'Resource owner password (ROPC)', reason: 'The app sees the password, MFA and Conditional Access cannot run, phishing-friendly. Entra blocks it for many accounts.' };
const ID_TOKEN_AS_API = { flow: 'Sending the ID token to an API', reason: 'ID tokens are for the client. APIs need an access token with their own audience.' };

function base(a: Answers): Recommendation {
  const confidential = a.canKeepSecret !== false;
  switch (a.appType) {
    case 'web':
      return {
        title: 'Web app with a server',
        protocol: 'OIDC',
        grant: `Authorization code + PKCE, confidential client (${a.runsInAzure ? 'managed identity / federated credential' : 'certificate (private_key_jwt) or client secret'})`,
        why: ['The server can keep a credential, so the code is redeemed with client authentication.', 'Tokens never touch the browser; the app keeps its own session cookie.', 'PKCE also protects the code against injection.'],
        avoid: [IMPLICIT, ROPC, ID_TOKEN_AS_API],
        actors: ['Browser', 'Web app', 'Entra ID'],
        sequence: [
          { from: 'Browser', to: 'Web app', label: 'GET /login' },
          { from: 'Web app', to: 'Browser', label: '302 → /authorize (client_id, redirect_uri, scope=openid…, state, nonce, code_challenge)' },
          { from: 'Browser', to: 'Entra ID', label: 'GET /authorize', note: 'sign-in, MFA, consent' },
          { from: 'Entra ID', to: 'Browser', label: '302 → redirect_uri?code&state (or form_post)' },
          { from: 'Browser', to: 'Web app', label: 'GET /callback?code&state' },
          { from: 'Web app', to: 'Entra ID', label: 'POST /token (code, code_verifier, client assertion or secret)' },
          { from: 'Entra ID', to: 'Web app', label: 'id_token, access_token, refresh_token' },
          { from: 'Web app', to: 'Browser', label: 'Set-Cookie: session (validated iss, aud, exp, nonce, signature)' },
        ],
        entra: ['App registration → Authentication → platform Web → redirect URI', 'Front-channel logout URL (optional, for single sign-out)', confidential ? 'Certificates & secrets → upload a certificate (preferred) or add a client secret' : 'No credential: use a public client', 'App roles + assignments for authorization; Assignment required = Yes to limit who can sign in'],
        validate: ['iss = https://login.microsoftonline.com/{tenant}/v2.0', 'aud = your client ID', 'exp / nbf with a little clock skew', 'nonce = the one you sent', 'signature with the tenant JWKS'],
        extras: [],
        test: [{ label: 'OIDC test page', to: '/test/oidc' }],
        setup: { label: 'Create it with one button (Entra ID admin)', to: '/entra?tab=setup' },
      };
    case 'spa':
      return a.hasBackend
        ? { ...base({ ...a, appType: 'web' }), title: 'Single-page app with its own backend (BFF)', why: ['A backend-for-frontend keeps tokens on the server and gives the SPA a cookie session: no tokens in browser storage.', 'Same flow as a server web app.'] }
        : {
            title: 'Single-page app (no backend)',
            protocol: 'OIDC',
            grant: 'Authorization code + PKCE, public client (SPA platform)',
            why: ['A browser cannot keep a secret, so PKCE replaces client authentication.', 'Register the redirect URI as "Single-page application" so Entra allows the cross-origin token call.'],
            avoid: [IMPLICIT, { flow: 'Storing tokens in localStorage', reason: 'Any XSS can read them. Keep them in memory; use a BFF if you can.' }, ID_TOKEN_AS_API],
            actors: ['SPA (browser)', 'Entra ID', 'API'],
            sequence: [
              { from: 'SPA (browser)', to: 'Entra ID', label: 'GET /authorize (code_challenge, state, nonce)' },
              { from: 'Entra ID', to: 'SPA (browser)', label: 'redirect_uri?code' },
              { from: 'SPA (browser)', to: 'Entra ID', label: 'POST /token (code, code_verifier) - CORS' },
              { from: 'Entra ID', to: 'SPA (browser)', label: 'id_token, access_token, refresh_token (24 h max for SPAs)' },
              { from: 'SPA (browser)', to: 'API', label: 'Authorization: Bearer access_token' },
            ],
            entra: ['Authentication → platform Single-page application → redirect URI', 'No client secret', 'Expose an API scope on the API app and add it under API permissions'],
            validate: ['The SPA validates nothing security-critical; the API validates the access token'],
            extras: ['AADSTS9002326 means the URI is registered under the Web platform instead of SPA.'],
            test: [{ label: 'OIDC test page (server-side equivalent)', to: '/test/oidc' }],
          };
    case 'mobile':
      return {
        title: 'Mobile or desktop app',
        protocol: 'OIDC',
        grant: 'Authorization code + PKCE, public client, system browser or broker',
        why: ['Native apps cannot keep a secret; PKCE protects the code.', 'The system browser or a broker (Authenticator, Windows WAM) gives SSO and passes device compliance to Conditional Access.'],
        avoid: [ROPC, { flow: 'Embedded web views', reason: 'No SSO with the system browser, and the app could read the password.' }],
        actors: ['App', 'System browser / broker', 'Entra ID'],
        sequence: [
          { from: 'App', to: 'System browser / broker', label: 'open /authorize (code_challenge)' },
          { from: 'System browser / broker', to: 'Entra ID', label: 'sign-in' },
          { from: 'Entra ID', to: 'App', label: 'redirect to msauth.{bundle}:// or http://localhost:{port}?code' },
          { from: 'App', to: 'Entra ID', label: 'POST /token (code, code_verifier)' },
          { from: 'Entra ID', to: 'App', label: 'tokens (kept in the OS keychain)' },
        ],
        entra: ['Authentication → Mobile and desktop applications → redirect URI', 'Allow public client flows only if you also need device code'],
        validate: ['The API validates the access token'],
        extras: [],
        test: [{ label: 'OAuth 2.0 flows', to: '/test/oauth2' }],
      };
    case 'device':
      return {
        title: 'Device without a browser (TV, CLI, IoT)',
        protocol: 'OAuth 2.0',
        grant: 'Device authorization grant (device code)',
        why: ['The user signs in on another device; the device polls the token endpoint.'],
        avoid: [ROPC, { flow: 'Device code for apps that have a browser', reason: 'Device code phishing is common; Conditional Access can block the flow. Use it only where it is needed.' }],
        actors: ['Device', 'Entra ID', 'User on a phone'],
        sequence: [
          { from: 'Device', to: 'Entra ID', label: 'POST /devicecode (client_id, scope)' },
          { from: 'Entra ID', to: 'Device', label: 'user_code, verification_uri, device_code' },
          { from: 'User on a phone', to: 'Entra ID', label: 'open microsoft.com/devicelogin, enter user_code, sign in' },
          { from: 'Device', to: 'Entra ID', label: 'POST /token (device_code) - poll until authorization_pending ends' },
          { from: 'Entra ID', to: 'Device', label: 'access_token, refresh_token' },
        ],
        entra: ['Authentication → Allow public client flows = Yes', 'Consider a Conditional Access policy for "Authentication flows → Device code flow"'],
        validate: ['The API validates the access token'],
        extras: [],
        test: [{ label: 'Device code (OAuth 2.0 flows)', to: '/test/oauth2' }],
      };
    case 'daemon':
      return {
        title: 'Daemon or background service (no user)',
        protocol: 'OAuth 2.0',
        grant: `Client credentials (${a.runsInAzure ? 'managed identity' : 'certificate preferred over secret'})`,
        why: ['There is no user, so the app authenticates as itself.', 'Permissions are application permissions (app roles) that an admin consents to once.'],
        avoid: [ROPC, { flow: 'A user account as a service account', reason: 'Passwords expire, MFA gets in the way, and the account has user rights it does not need.' }],
        actors: ['Daemon', 'Entra ID', 'API'],
        sequence: [
          { from: 'Daemon', to: 'Entra ID', label: 'POST /token (grant_type=client_credentials, scope=api://…/.default, client assertion)' },
          { from: 'Entra ID', to: 'Daemon', label: 'access_token with roles = [Lab.Read.All] (idtyp = app)' },
          { from: 'Daemon', to: 'API', label: 'Authorization: Bearer access_token' },
        ],
        entra: ['API app → App roles with allowed member type Applications', 'Client app → API permissions → Application permission → Grant admin consent', a.runsInAzure ? 'Use a managed identity: no credential to rotate' : 'Certificates & secrets → upload a certificate'],
        validate: ['The API checks roles (not scp) for app-only tokens', 'idtyp = app, or no scp claim'],
        extras: ['The scope is always {resource}/.default for client credentials.'],
        test: [{ label: 'Client credentials (OAuth 2.0 flows)', to: '/test/oauth2' }],
        setup: { label: 'TrustBench - API has Lab.Read.All ready (Entra ID admin)', to: '/entra?tab=setup' },
      };
    case 'api':
      return {
        title: 'Web API',
        protocol: 'OAuth 2.0',
        grant: (a.needs ?? []).includes('onBehalfOf') ? 'Validate bearer tokens; call downstream APIs with on-behalf-of' : 'Validate bearer access tokens (the API is a resource server)',
        why: ['The API never signs users in; it accepts access tokens issued for its own audience.', 'Delegated calls carry scp (scopes), app-only calls carry roles.'],
        avoid: [{ flow: 'Accepting ID tokens or Graph tokens', reason: 'Wrong audience. Graph tokens cannot even be validated by you.' }, { flow: 'Passing the incoming token to another API', reason: 'Its audience is your API. Use on-behalf-of to get a token for the next API.' }],
        actors: ['Client', 'API', 'Entra ID', ...((a.needs ?? []).includes('onBehalfOf') ? ['Downstream API'] : [])],
        sequence: [
          { from: 'Client', to: 'API', label: 'Authorization: Bearer access_token (aud = api://…)' },
          { from: 'API', to: 'Entra ID', label: 'GET JWKS (cached)', note: 'validate iss, aud, exp, signature, scp/roles' },
          ...((a.needs ?? []).includes('onBehalfOf')
            ? [
                { from: 'API', to: 'Entra ID', label: 'POST /token (grant_type=jwt-bearer, assertion=incoming token, requested_token_use=on_behalf_of)' },
                { from: 'Entra ID', to: 'API', label: 'access_token for the downstream API' },
                { from: 'API', to: 'Downstream API', label: 'Bearer token (as the same user)' },
              ]
            : []),
          { from: 'API', to: 'Client', label: '200 or 401/403 with WWW-Authenticate' },
        ],
        entra: ['Expose an API → Application ID URI and scopes', 'App roles for app-only callers', 'Manifest requestedAccessTokenVersion = 2 for v2 tokens', ...((a.needs ?? []).includes('onBehalfOf') ? ['A client secret or certificate on the API app (it is a client for the downstream call)', 'API permissions for the downstream API + admin consent'] : [])],
        validate: ['iss = v2 issuer (or v1 sts.windows.net if the API asks for v1)', 'aud = App ID URI or client ID', 'scp for delegated, roles for app-only', 'signature with the tenant JWKS, exp'],
        extras: [],
        test: [{ label: 'OAuth 2.0 flows (API call, on-behalf-of)', to: '/test/oauth2' }],
        setup: { label: 'TrustBench - API is created by the one-button setup', to: '/entra?tab=setup' },
      };
    case 'legacy':
      return {
        title: 'Enterprise / SaaS app that speaks SAML',
        protocol: 'SAML 2.0',
        grant: 'SP-initiated Web SSO (HTTP-Redirect AuthnRequest, HTTP-POST Response), signed assertion',
        why: ['Most enterprise apps support SAML; Entra handles it as an enterprise app.', 'SP-initiated keeps InResponseTo checks; IdP-initiated is a convenience with replay risk.'],
        avoid: [{ flow: 'Unsigned or SHA-1 assertions', reason: 'Require signatures with SHA-256.' }, { flow: 'IdP-initiated only', reason: 'Unsolicited responses cannot be tied to a request; allow them only when needed.' }],
        actors: ['Browser', 'App (SP)', 'Entra ID (IdP)'],
        sequence: [
          { from: 'Browser', to: 'App (SP)', label: 'GET protected page' },
          { from: 'App (SP)', to: 'Browser', label: '302 → Entra SAML endpoint ?SAMLRequest (deflate+base64), RelayState' },
          { from: 'Browser', to: 'Entra ID (IdP)', label: 'AuthnRequest (Issuer = Entity ID, ACS URL)' },
          { from: 'Entra ID (IdP)', to: 'Browser', label: 'HTML form auto-POST SAMLResponse' },
          { from: 'Browser', to: 'App (SP)', label: 'POST /acs SAMLResponse', note: 'check signature, Audience, Recipient, NotOnOrAfter, InResponseTo' },
        ],
        entra: ['Enterprise applications → New → Non-gallery (or the gallery app)', 'Basic SAML configuration: Identifier (Entity ID), Reply URL (ACS), Sign-on URL, Logout URL', 'Attributes & claims: NameID, role / group claims', 'SAML signing certificate: download the metadata; plan rollovers', 'Users and groups: assign who may sign in'],
        validate: ['Signature with the IdP certificate from metadata', 'Audience = your Entity ID', 'Recipient / Destination = ACS URL', 'NotBefore / NotOnOrAfter', 'InResponseTo = your request ID'],
        extras: [],
        test: [{ label: 'SAML test page', to: '/test/saml' }],
        setup: { label: 'TrustBench - SAML is created by the one-button setup', to: '/entra?tab=setup' },
      };
    case 'windows':
      return {
        title: 'On-premises Windows / intranet app',
        protocol: 'Kerberos',
        grant: 'Integrated Windows Authentication (SPNEGO / Negotiate) against Active Directory',
        why: ['Domain-joined users get silent SSO with their logon ticket.', 'For remote access, publish it with Entra application proxy and Kerberos constrained delegation, or move it to OIDC.'],
        avoid: [{ flow: 'NTLM fallback', reason: 'Weaker, relayable; make sure the SPN is right so Kerberos is used.' }, { flow: 'Forms login against LDAP', reason: 'The app handles passwords; no MFA.' }],
        actors: ['Workstation', 'KDC', 'Web app'],
        sequence: [
          { from: 'Workstation', to: 'KDC', label: 'AS-REQ (kinit / Windows logon) → TGT' },
          { from: 'Workstation', to: 'Web app', label: 'GET / → 401 WWW-Authenticate: Negotiate' },
          { from: 'Workstation', to: 'KDC', label: 'TGS-REQ for HTTP/host → service ticket' },
          { from: 'Workstation', to: 'Web app', label: 'Authorization: Negotiate <AP-REQ>', note: 'decrypted with the keytab' },
          { from: 'Web app', to: 'Workstation', label: '200 (+ mutual auth token)' },
        ],
        entra: ['Optional: Entra application proxy + KCD for remote users', 'Hybrid: Entra Kerberos / cloud Kerberos trust for Entra-joined devices'],
        validate: ['SPN matches the host name the browser uses', 'Keytab key version (kvno) matches the KDC', 'Clock skew under 5 minutes'],
        extras: ['MIT Kerberos (this lab) has no PAC: the app maps principals to roles. Active Directory puts group SIDs in the PAC.'],
        test: [{ label: 'Kerberos lab', to: '/kerberos' }],
      };
  }
}

/** The recommendation for a set of answers. */
export function recommend(a: Answers): Recommendation {
  if (!a?.appType) throw Object.assign(new Error('appType is required'), { status: 400 });
  const r = base(a);
  const needs = new Set(a.needs ?? []);
  const entra = [...r.entra];
  const extras = [...r.extras];
  const test = [...r.test];
  if (a.audience === 'multitenant') {
    entra.push('Supported account types: multiple organizations (signInAudience AzureADMultipleOrgs); authority /organizations');
    extras.push('Each customer tenant consents once; validate tid / issuer against an allow-list of tenants.');
  }
  if (a.audience === 'customers') extras.push('Customers sign in through an Entra External ID (CIAM) tenant with the same OIDC flows, plus self-service sign-up.');
  if (needs.has('callApi') && r.protocol === 'OIDC') {
    const client = r.actors.find((x) => ['Web app', 'SPA (browser)', 'App'].includes(x));
    if (client && !r.sequence.some((s) => s.to === 'API')) r.sequence.push({ from: client, to: 'API', label: 'Authorization: Bearer access_token (scope api://…/Lab.Read)' });
    if (!r.actors.includes('API')) r.actors.push('API');
    entra.push('API permissions → your API scope (delegated) → grant consent');
  }
  if (needs.has('callGraph')) entra.push('API permissions → Microsoft Graph → delegated User.Read (or what you need)');
  if (needs.has('roles')) {
    extras.push('Prefer app roles over groups: names are stable, they appear in the roles claim, and there is no 200-group overage.');
    entra.push('Enterprise app → Users and groups → assign roles; Properties → Assignment required = Yes');
    test.push({ label: 'Role-based access', to: '/rbac' }, { label: 'Role model designer', to: '/lifecycle' });
  }
  if (needs.has('provisioning')) {
    extras.push('Provision accounts ahead of the first sign-in with SCIM 2.0 (Entra provisioning), or create them just-in-time from token claims. SCIM also deactivates leavers.');
    test.push({ label: 'SCIM provisioning', to: '/scim-lab' }, { label: 'Joiner / mover / leaver', to: '/lifecycle?tab=jml' });
  }
  if (needs.has('logout')) extras.push(r.protocol === 'SAML 2.0' ? 'Single logout: register the Logout URL; Entra sends a LogoutRequest to other SAML apps only in some cases - plan for local logout too.' : 'Logout: clear the app session, then redirect to end_session_endpoint (RP-initiated). Register a front-channel logout URL to be told about sign-outs in other apps.');
  return { ...r, entra, extras, test };
}

export function flowsRouter() {
  const r = Router();
  r.post('/api/flows/recommend', express.json(), (req: Request, res: Response) => {
    try {
      res.json(recommend(req.body as Answers));
    } catch (e: any) {
      res.status(e.status ?? 400).json({ error: e.message });
    }
  });
  return r;
}

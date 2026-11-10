// One registry for the menu, the page titles, the "jump to" palette and the in-page help.
// Help text supports **bold**, `code` and [links](/path) (see components/PageHelp.tsx).

export type HelpLink = { label: string; href: string };
export type PageHelpInfo = {
  /** One or two sentences: what the page is for. */
  intro: string;
  /** How to use it, in order. */
  steps: string[];
  /** Gotchas and things worth knowing. */
  tips?: string[];
  /** Lab IDs (front matter `id`) that practise this page. */
  labs?: string[];
  /** Primary-source references (also in docs/reading.md). */
  refs?: HelpLink[];
};
export type PageInfo = { to: string; label: string; icon: string; blurb: string; keywords?: string; help?: PageHelpInfo };
export type NavSection = { title: string; items: PageInfo[] };

const REF = {
  oidcCore: { label: 'OpenID Connect Core 1.0', href: 'https://openid.net/specs/openid-connect-core-1_0.html' },
  entraOidc: { label: 'Entra: OpenID Connect on the Microsoft identity platform', href: 'https://learn.microsoft.com/entra/identity-platform/v2-protocols-oidc' },
  pkce: { label: 'RFC 7636 - PKCE', href: 'https://www.rfc-editor.org/rfc/rfc7636' },
  cae: { label: 'Entra: Continuous access evaluation', href: 'https://learn.microsoft.com/entra/identity/conditional-access/concept-continuous-access-evaluation' },
  claimsChallenge: { label: 'Entra: Claims challenges and client capabilities', href: 'https://learn.microsoft.com/entra/identity-platform/claims-challenge' },
  oauth: { label: 'RFC 6749 - OAuth 2.0', href: 'https://www.rfc-editor.org/rfc/rfc6749' },
  device: { label: 'RFC 8628 - Device authorization grant', href: 'https://www.rfc-editor.org/rfc/rfc8628' },
  bcp: { label: 'RFC 9700 - OAuth 2.0 security best current practice', href: 'https://www.rfc-editor.org/rfc/rfc9700' },
  entraCc: { label: 'Entra: client credentials flow', href: 'https://learn.microsoft.com/entra/identity-platform/v2-oauth2-client-creds-grant-flow' },
  entraObo: { label: 'Entra: on-behalf-of flow', href: 'https://learn.microsoft.com/entra/identity-platform/v2-oauth2-on-behalf-of-flow' },
  entraTokens: { label: 'Entra: access tokens (v1.0 and v2.0)', href: 'https://learn.microsoft.com/entra/identity-platform/access-tokens' },
  appRoles: { label: 'Entra: add app roles to an application', href: 'https://learn.microsoft.com/entra/identity-platform/howto-add-app-roles-in-apps' },
  saml: { label: 'OASIS SAML 2.0 technical overview', href: 'https://docs.oasis-open.org/security/saml/Post2.0/sstc-saml-tech-overview-2.0.html' },
  entraSaml: { label: 'Entra: single sign-on SAML protocol', href: 'https://learn.microsoft.com/entra/identity-platform/single-sign-on-saml-protocol' },
  scimCore: { label: 'RFC 7643 - SCIM core schema', href: 'https://www.rfc-editor.org/rfc/rfc7643' },
  scimProto: { label: 'RFC 7644 - SCIM protocol', href: 'https://www.rfc-editor.org/rfc/rfc7644' },
  entraScim: { label: 'Entra: develop a SCIM endpoint for provisioning', href: 'https://learn.microsoft.com/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups' },
  krb: { label: 'RFC 4120 - Kerberos V5', href: 'https://www.rfc-editor.org/rfc/rfc4120' },
  spnego: { label: 'RFC 4559 - SPNEGO HTTP authentication', href: 'https://www.rfc-editor.org/rfc/rfc4559' },
  mit: { label: 'MIT Kerberos documentation', href: 'https://web.mit.edu/kerberos/krb5-latest/doc/' },
  aadsts: { label: 'Entra: AADSTS error codes', href: 'https://learn.microsoft.com/entra/identity-platform/reference-error-codes' },
  jwt: { label: 'RFC 7519 - JSON Web Token', href: 'https://www.rfc-editor.org/rfc/rfc7519' },
  keycloak: { label: 'Keycloak server administration guide', href: 'https://www.keycloak.org/docs/latest/server_admin/' },
} satisfies Record<string, HelpLink>;

export const NAV: NavSection[] = [
  {
    title: 'Start here',
    items: [
      {
        to: '/',
        label: 'Dashboard',
        icon: '◎',
        blurb: 'Services, connections, test sessions and lab progress at a glance',
        keywords: 'home overview status',
        help: {
          intro: 'Your home base: what is running, what is configured, who is signed in and how far you are in the labs.',
          steps: [
            'Check **Lab services**: everything should be green. If a service is red, run `docker compose --profile test up -d` and reload.',
            'Look at **Connections**. One marked *needs setup* is missing values: click **Configure**, or let [Entra ID admin](/entra) create the Entra apps for you.',
            'Click **Test login** on a ready connection. You come back here and the session shows under **Active test sessions**.',
            'Use **Reset lab** (top right) whenever you want to repeat an exercise from a clean state.',
          ],
          tips: [
            'No tenant yet? The `keycloak` connections work fully offline when the stack runs with `--profile test`.',
            'The lab console itself needs no login. Only the test sign-ins go through an identity provider.',
          ],
          labs: ['welcome', 'keycloak-offline'],
        },
      },
      {
        to: '/labs',
        label: 'Guided labs',
        icon: '📘',
        blurb: 'Step-by-step exercises that check themselves',
        keywords: 'tutorial exercise course learn',
        help: {
          intro: 'Each lab tells you what to configure, what to click and what to look for, and ticks its checks off by itself as the trace sees the right events.',
          steps: [
            'New here? Start with **Welcome**, then **Practise offline with Keycloak** if you have no tenant yet.',
            'Open a lab and read **Before you start** for what it needs.',
            'Work through the steps; keep the lab open in one tab and the page you test on in another.',
            'Watch the checks at the top of the lab turn green.',
          ],
          tips: [
            'Tracks run from Getting started through OIDC, OAuth 2.0, RBAC, SAML, Kerberos and SCIM. The Concepts track explains the ideas behind them and works as a reference.',
            'A lab reset clears lab progress along with the trace, so you can do a lab again.',
          ],
          labs: ['welcome', 'concept-cheatsheet'],
        },
      },
      {
        to: '/flows',
        label: 'Flow designer',
        icon: '🧭',
        blurb: 'Which protocol and grant should an app use?',
        keywords: 'design architecture choose grant recommend',
        help: {
          intro: 'Describe an application and get the protocol and grant to use, what to avoid and why, the message sequence and what to configure in Entra ID.',
          steps: [
            '**1 · What kind of app?** Pick the closest match: web app, single-page app, mobile, daemon, device, API, SaaS or on-premises.',
            '**2 · Who signs in?** and **3 · What does it need?** Tick roles, Graph, your own API, provisioning or single sign-out.',
            'Read the recommendation, the flows under **Avoid** with their reasons, and the settings under **Configure in Entra ID**.',
            'Follow the link to try the same flow in TrustBench.',
          ],
          tips: ['The recommendations follow the OAuth 2.0 security best current practice: no implicit grant, PKCE everywhere, certificates over secrets.'],
          labs: ['concept-cheatsheet'],
          refs: [REF.bcp, REF.oidcCore],
        },
      },
      {
        to: '/about',
        label: 'About',
        icon: 'ⓘ',
        blurb: 'Who builds TrustBench, and how to support it',
        keywords: 'author contact sponsor support github website email',
        help: {
          intro: 'Who builds TrustBench and how to reach them.',
          steps: ['The author card links to the website, GitHub and email.', '**Support this project** links to GitHub Sponsors. It opens in a new tab.'],
        },
      },
    ],
  },
  {
    title: 'Set up',
    items: [
      {
        to: '/entra',
        label: 'Entra ID admin',
        icon: '🏢',
        blurb: 'Sign in as an admin; create, change and drill the Entra apps',
        keywords: 'tenant azure graph setup bootstrap app registration enterprise',
        help: {
          intro: 'Do everything you would do in the Entra portal from here: create the TrustBench apps with one button, assign roles, change settings and run break-it drills. Every change is a Microsoft Graph call you can read in the trace.',
          steps: [
            '**1 · Connect admin**: register the setup app once (the page lists every value to copy) or use the Azure CLI agent, then sign in.',
            'Read the preflight: it lists which features your admin roles allow.',
            '**2 · Set up & apps**: click **Set up everything**, optionally with test users. Each step is listed as it runs.',
            '**Users & roles** and **Settings & drills**: assign roles, change a setting or start a drill, see the error, then click **Fix**.',
            '**Test sign-in**: sign in with OIDC and SAML as yourself and as a test user.',
          ],
          tips: [
            'TrustBench only changes or deletes what it created: apps tagged `trustbench` and users named `tb-…`. The setup app and the rest of the tenant are never touched.',
            'Use a test tenant. Admin tokens stay in server memory and never reach the browser; a server restart signs the admin out.',
            'Entra applies some changes with a delay. If a drill does not bite at once, wait a minute and sign in again.',
          ],
          labs: ['entra-one-button-setup', 'entra-app-roles'],
          refs: [REF.aadsts, REF.appRoles],
        },
      },
      {
        to: '/connections',
        label: 'Connections',
        icon: '🔌',
        blurb: 'One IdP configuration per protocol, with the values to register',
        keywords: 'idp client id secret metadata certificate keycloak',
        help: {
          intro: 'A connection is one identity provider configuration for one protocol. Each shows the exact values to paste into the IdP and what is still missing.',
          steps: [
            'Pick a connection, or click **+ New connection** for another tenant or IdP.',
            'Copy the values under *Register these values* (redirect URI, entity ID, ACS URL) into the IdP.',
            'Fill in what the IdP gives you back: tenant, client ID, secret or certificate. For SAML, use **Import IdP metadata**.',
            'Run the **Discovery test**, then **Test login** from the Dashboard or the protocol page.',
          ],
          tips: [
            'Several connections per protocol are fine, for example Entra and Keycloak side by side. Each protocol page has a picker.',
            '[Entra ID admin](/entra) fills in the Entra connections for you. A factory reset deletes connections and re-creates the defaults.',
          ],
          labs: ['entra-oidc-signin', 'entra-saml-sp-initiated', 'entra-oidc-certificate'],
        },
      },
    ],
  },
  {
    title: 'Test sign-in',
    items: [
      {
        to: '/test/oidc',
        label: 'OpenID Connect',
        icon: '🪪',
        blurb: 'Auth code + PKCE, ID and access tokens, refresh, three logouts',
        keywords: 'oidc login id token claims pkce prompt logout refresh',
        help: {
          intro: 'Sign in with the authorization code flow and PKCE, then inspect every token and validation step.',
          steps: [
            'Choose a connection (top right) and, if you like, a `prompt` option. Then sign in.',
            'Read the **Summary**, then the **ID token claims** and **Access token claims** tabs.',
            'Use **Check access with your roles** to see what the roles in the token allow.',
            'Try the three logouts and watch which ones also end the IdP session.',
          ],
          tips: [
            '`prompt=none` is silent: it fails with `login_required` when there is no IdP session. That is how silent SSO is tested.',
            'An access token for Microsoft Graph is not meant for your app: its audience is Graph, so your app cannot validate it.',
            'CAE (Entra): sign in with the `cp1` option, revoke the sessions of the test user, call Graph /me again and answer the claims challenge. The **CAE drill** card walks through it.',
          ],
          labs: ['entra-oidc-signin', 'entra-oidc-logout', 'entra-oidc-certificate', 'entra-groups-claims'],
          refs: [REF.oidcCore, REF.entraOidc, REF.pkce, REF.cae, REF.claimsChallenge],
        },
      },
      {
        to: '/test/oauth2',
        label: 'OAuth 2.0 flows',
        icon: '🔑',
        blurb: 'API tokens with each grant; call the protected lab API',
        keywords: 'client credentials device code scope app role api obo',
        help: {
          intro: 'OAuth 2.0 is about access to APIs, not sign-in. Get tokens with different grants, then call the protected lab API and see how it checks them.',
          steps: [
            'Card **1** uses your OIDC refresh token to get a delegated token for the lab API, so sign in on [OpenID Connect](/test/oidc) first.',
            'Card **2**: client credentials. An app-only token with app roles and no user.',
            'Card **3**: device code. Open the link, enter the code, and wait for the token.',
            'Card **4**: call the lab API with any of the tokens and read why it was allowed or refused.',
          ],
          tips: [
            'Delegated tokens carry `scp` (scopes); app-only tokens carry `roles`. The API checks the right one for each kind.',
            'Entra issues v1.0 or v2.0 access tokens only. TrustBench registers its API for v2.0.',
          ],
          labs: ['entra-oauth-api-scopes', 'entra-oauth-client-credentials', 'entra-oauth-device-code', 'entra-oauth-obo'],
          refs: [REF.oauth, REF.device, REF.entraCc, REF.entraObo, REF.entraTokens],
        },
      },
      {
        to: '/test/saml',
        label: 'SAML 2.0',
        icon: '📜',
        blurb: 'SP- and IdP-initiated SSO, assertion checks, single logout',
        keywords: 'saml assertion acs entity id idp sp slo metadata',
        help: {
          intro: 'TrustBench is the service provider. It sends an AuthnRequest through the browser; the IdP posts a signed SAMLResponse back to the ACS, and every check is listed.',
          steps: [
            'Copy **Values for the IdP** (entity ID and ACS URL) into the enterprise app, or let [Entra ID admin](/entra) do it.',
            'Start **SP-initiated sign-in**.',
            'Read the **Validation checks** tab: signature, audience, recipient, time window and InResponseTo.',
            'Try **IdP-initiated SSO** and **Logout**, and compare the two in the trace.',
          ],
          tips: ['Most SAML errors are a mismatch: entity ID versus identifier, ACS versus reply URL, or an old signing certificate after a rollover.'],
          labs: ['entra-saml-sp-initiated', 'entra-saml-idp-initiated', 'entra-saml-signing', 'entra-saml-slo', 'entra-saml-troubleshooting'],
          refs: [REF.saml, REF.entraSaml],
        },
      },
      {
        to: '/kerberos',
        label: 'Kerberos / SPNEGO',
        icon: '🎟',
        blurb: 'Your own KDC: tickets, HTTP Negotiate and drills',
        keywords: 'kerberos kinit tgt spn keytab negotiate kdc realm',
        help: {
          intro: 'A complete offline realm, LAB.LOCAL: an MIT KDC, a workstation and a web service that accepts HTTP Negotiate.',
          steps: [
            'Under **Workstation actions**, pick a test user and click **1 · kinit (get TGT)**.',
            'Call the web service: the workstation asks the KDC for a service ticket and sends it as `Authorization: Negotiate`.',
            'Follow each step in the **Terminal**, **What happens** and the **KDC log**.',
            'Run a **Break-it drill** (wrong SPN, stale keytab, clock skew, no ticket), read the error, and fix it.',
          ],
          tips: [
            'Kerberos needs host names, not IP addresses: the SPN is built from the name you call.',
            '**Reset realm** re-creates LAB.LOCAL from the seed and removes principals you added.',
          ],
          labs: ['kerberos-first-ticket', 'kerberos-break-it', 'concept-kerberos-entra'],
          refs: [REF.krb, REF.spnego, REF.mit],
        },
      },
    ],
  },
  {
    title: 'Identity & access',
    items: [
      {
        to: '/scim-lab',
        label: 'SCIM provisioning',
        icon: '👥',
        blurb: 'Entra creates, updates and deactivates users here',
        keywords: 'scim provisioning users groups deprovision tunnel',
        help: {
          intro: 'TrustBench is a SCIM service provider, like a SaaS app. Entra provisioning creates, updates and deactivates users and groups here, and every request is logged.',
          steps: [
            'No tenant? Click a replay under **Replay an Entra provisioning conversation** to see create, update and deactivate.',
            'With a tenant: start the tunnel (Entra needs a public HTTPS URL), then follow **Entra provisioning in 6 steps**, or let [Entra ID admin](/entra) set it up.',
            'Watch the **SCIM request log**. Each request is explained, including the Entra quirks.',
            'Click a user or group to see the stored resource.',
          ],
          tips: [
            'Entra deprovisions in two steps: first `active: false` (soft delete), the hard delete comes later.',
            'The endpoint needs the bearer token shown on this page. The tunnel exposes only `/scim/v2`.',
          ],
          labs: ['entra-scim-basics', 'entra-scim-deprovision'],
          refs: [REF.scimCore, REF.scimProto, REF.entraScim],
        },
      },
      {
        to: '/rbac',
        label: 'Role-based access',
        icon: '🛡',
        blurb: 'One policy across OIDC, SAML, Kerberos and SCIM',
        keywords: 'rbac roles authorization policy groups app roles 403',
        help: {
          intro: 'Every protocol ends in the same question: what may this user do? TrustBench turns each sign-in into one identity and evaluates one policy, with the reason for every decision.',
          steps: [
            'Sign in with any protocol. The **Access matrix** shows every identity and what it may open; click a cell for the reason.',
            'Read **Where roles come from**: app roles, SAML attributes, the Kerberos principal, SCIM groups.',
            'Change the **Policy** (role per resource, group to role) and click **Save policy**.',
            'Under **Call a protected endpoint**, call a resource as one of the identities and read the allow or deny.',
          ],
          tips: ['Roles change only with a new token. After changing an assignment, sign in again.'],
          labs: ['rbac-one-policy', 'entra-app-roles'],
          refs: [REF.appRoles],
        },
      },
      {
        to: '/lifecycle',
        label: 'Roles & lifecycle',
        icon: '🔄',
        blurb: 'Design a role model; run joiner, mover and leaver',
        keywords: 'jml joiner mover leaver rehire role model birthright department',
        help: {
          intro: 'Design the role model once, then run a joiner, mover and leaver through Keycloak or Entra ID and watch access change on every protocol.',
          steps: [
            '**Role model**: define the roles, which resource each opens and the birthright group per department, then **Apply**.',
            '**Joiner / mover / leaver**: pick Keycloak or Entra ID and run the joiner.',
            'Move the user to another department, then run the leaver. After each step the checks show sign-in, roles, SCIM and Kerberos.',
            'Rehire the user to see access come back.',
          ],
          tips: ['Revoking sessions ends refresh tokens and session cookies, not access tokens already issued. On Entra those live 60 to 90 minutes: that is the leaver gap.'],
          labs: ['rbac-role-model-jml'],
        },
      },
    ],
  },
  {
    title: 'Troubleshoot',
    items: [
      {
        to: '/debug',
        label: 'Sign-in debugger',
        icon: '🩺',
        blurb: 'Paste an error, token or SAML message; get the likely fix',
        keywords: 'aadsts error troubleshoot fix diagnose',
        help: {
          intro: 'Paste what you have and get a checklist: the likely cause, the fix, and a link to where to change it.',
          steps: [
            'Paste the error page text, the callback URL, a token, a SAML message or a Kerberos error. Or pick one of the **Recent failures**.',
            'Click **Analyze** and work down the checklist.',
            'Follow the link to the setting that needs to change.',
            'Signed in as an Entra admin? The **Entra sign-in logs** show the server-side reason.',
          ],
          tips: ['The AADSTS code is the fastest clue. [Decoder tools](/tools) has the full lookup.'],
          labs: ['entra-saml-troubleshooting', 'kerberos-break-it'],
          refs: [REF.aadsts],
        },
      },
      {
        to: '/trace',
        label: 'Protocol trace',
        icon: '📡',
        blurb: 'Every message on the wire, live',
        keywords: 'log events wire redirect payload export',
        help: {
          intro: 'Every redirect, token response, assertion, ticket and provisioning call, in order.',
          steps: [
            'Keep this page open in a second tab while you run a flow.',
            'Filter by protocol or level, or search (for example `AADSTS50011` or `nonce`).',
            'Click an event to see the full payload and the explanation of any error.',
            '**Export (redacted JSON)** to share a trace. Tokens, secrets and passwords are removed.',
          ],
          tips: ['A lab reset clears the trace.'],
        },
      },
      {
        to: '/tools',
        label: 'Decoder tools',
        icon: '🧰',
        blurb: 'JWT, SAML, claims and error codes, decoded offline',
        keywords: 'jwt decode saml base64 claims error lookup',
        help: {
          intro: 'Offline helpers. Everything is decoded by the lab server on your machine; nothing goes to a third-party website.',
          steps: [
            '**JWT decoder / validator**: paste a token to see the header, the claims and what kind of token it is.',
            '**SAML message decoder**: paste a SAMLRequest or SAMLResponse to get readable XML.',
            '**Claim reference** explains claims and SAML attributes; **Error code lookup** explains AADSTS and Kerberos errors.',
          ],
          tips: ['Never paste production tokens into online decoders. They are bearer credentials until they expire.'],
          refs: [REF.jwt, REF.aadsts],
        },
      },
    ],
  },
];

export const PAGES: Array<PageInfo & { section: string }> = NAV.flatMap((s) => s.items.map((i) => ({ ...i, section: s.title })));

/** The page a path belongs to: exact match first, then the longest prefix (so /labs/x → Guided labs). */
export function pageFor(path: string) {
  const exact = PAGES.find((p) => p.to === path);
  if (exact) return exact;
  return PAGES.filter((p) => p.to !== '/' && path.startsWith(`${p.to}/`)).sort((a, b) => b.to.length - a.to.length)[0];
}

export { REF as REFERENCES };

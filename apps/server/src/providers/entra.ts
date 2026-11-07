import { COMMON_OIDC_FIELDS, COMMON_SAML_FIELDS, type ProviderAdapter } from './types.ts';

const LOGIN = 'https://login.microsoftonline.com';
const APP_REG = 'Entra admin center → Identity → Applications → App registrations → (your app)';
const ENT_APP = 'Entra admin center → Identity → Applications → Enterprise applications → (your app)';

export const entra: ProviderAdapter = {
  id: 'entra',
  label: 'Microsoft Entra ID',
  description: 'Microsoft Entra ID (formerly Azure AD) - v2.0 endpoints for OIDC/OAuth2, SAML 2.0 enterprise applications.',
  oidc: {
    fields: [
      { key: 'tenantId', label: 'Directory (tenant) ID', type: 'text', required: true, help: 'GUID from App registration → Overview. (You can also use a verified domain name.)' },
      ...COMMON_OIDC_FIELDS,
      { key: 'apiAppId', label: 'Lab API - Application (client) ID', type: 'text', help: 'App registration that exposes the Lab.Read / Lab.Write scopes (for the OAuth2 labs).' },
      { key: 'apiScope', label: 'Lab API read scope', type: 'text', placeholder: 'api://<api-app-id>/Lab.Read' },
      { key: 'apiWriteScope', label: 'Lab API write scope', type: 'text', placeholder: 'api://<api-app-id>/Lab.Write' },
      { key: 'apiClientSecret', label: 'Lab API client secret (for on-behalf-of)', type: 'secret' },
    ],
    defaults: { scopes: 'openid profile email offline_access User.Read', clientAuth: 'client_secret_post', responseMode: 'query' },
    issuer: (c) => `${LOGIN}/${c.tenantId}/v2.0`,
    discoveryUrl: (c) => `${LOGIN}/${c.tenantId}/v2.0/.well-known/openid-configuration`,
    endSessionParams: (_c, { claims }): Record<string, string> => {
      // Entra uses the optional "login_hint" ID token claim as logout_hint to skip the account picker.
      const hint = claims.login_hint;
      return typeof hint === 'string' ? { logout_hint: hint } : {};
    },
    labApi: (c) =>
      c.apiAppId
        ? {
            issuers: [`${LOGIN}/${c.tenantId}/v2.0`, `https://sts.windows.net/${c.tenantId}/`],
            audiences: [c.apiAppId, `api://${c.apiAppId}`],
            jwksUri: `${LOGIN}/${c.tenantId}/discovery/v2.0/keys`,
            obo: c.apiClientSecret
              ? { tokenEndpoint: `${LOGIN}/${c.tenantId}/oauth2/v2.0/token`, clientId: c.apiAppId, clientSecret: c.apiClientSecret, graphScope: 'https://graph.microsoft.com/User.Read' }
              : undefined,
          }
        : null,
    capabilities: { obo: true, deviceCode: true, frontChannelLogout: true, graph: true, refreshUpscope: true },
    missing: (c) => [!c.tenantId && 'tenantId', !c.clientId && 'clientId', (c.clientAuth === 'client_secret_post' || c.clientAuth === 'client_secret_basic') && !c.clientSecret && 'clientSecret'].filter(Boolean) as string[],
    setup: (u, c) => [
      { label: 'Redirect URI (platform: Web)', value: u.callback, where: `${APP_REG} → Authentication → Add a platform → Web`, kind: 'url' },
      { label: 'Post-logout redirect (add as a 2nd Web redirect URI)', value: u.loggedOut, where: `${APP_REG} → Authentication → Web → Redirect URIs (Entra only honours registered post_logout_redirect_uri values)`, kind: 'url' },
      { label: 'Front-channel logout URL', value: u.frontchannel, where: `${APP_REG} → Authentication → Front-channel logout URL`, kind: 'url' },
      { label: 'Client certificate (private_key_jwt)', value: u.certDownload, where: `${APP_REG} → Certificates & secrets → Certificates → Upload certificate`, kind: 'download' },
      { label: 'Allow public client flows (device code)', value: 'Yes', where: `${APP_REG} → Authentication → Advanced settings → Allow public client flows`, kind: 'text' },
      { label: 'App roles', value: 'Lab.Admin, Lab.Editor, Lab.Viewer (Allowed member types: Users/Groups)', where: `${APP_REG} → App roles → Create app role; then assign users in Enterprise applications → Users and groups`, kind: 'text' },
      { label: 'Optional claims (ID token)', value: 'email, login_hint, groups (Token configuration)', where: `${APP_REG} → Token configuration`, kind: 'text' },
      ...(c.apiAppId
        ? [{ label: 'API permission to the Lab API', value: c.apiScope || `api://${c.apiAppId}/Lab.Read`, where: `${APP_REG} → API permissions → Add → My APIs → TrustBench - API`, kind: 'text' as const }]
        : []),
    ],
  },
  saml: {
    fields: [
      { key: 'tenantId', label: 'Directory (tenant) ID', type: 'text', required: true },
      { key: 'appId', label: 'Enterprise app - Application ID', type: 'text', help: 'Used to build the app-specific federation metadata URL.' },
      ...COMMON_SAML_FIELDS,
    ],
    defaults: {
      signAuthnRequest: false,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      disableRequestedAuthnContext: true,
      allowIdpInitiated: true,
      clockSkewSec: 120,
      roleAttribute: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role',
      groupAttribute: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups',
    },
    derive: (c) =>
      c.tenantId
        ? {
            entryPoint: `${LOGIN}/${c.tenantId}/saml2`,
            logoutUrl: `${LOGIN}/${c.tenantId}/saml2`,
            idpIssuer: `https://sts.windows.net/${c.tenantId}/`,
            metadataUrl: c.appId ? `${LOGIN}/${c.tenantId}/federationmetadata/2007-06/federationmetadata.xml?appid=${c.appId}` : undefined,
          }
        : {},
    roleAttribute: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role',
    groupAttribute: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups',
    emailAttributes: ['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'],
    nameAttributes: ['http://schemas.microsoft.com/identity/claims/displayname', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'],
    missing: (c) => [!c.tenantId && 'tenantId', !c.idpCert && 'idpCert (import metadata)'].filter(Boolean) as string[],
    setup: (u) => [
      { label: 'Identifier (Entity ID)', value: u.entityId, where: `${ENT_APP} → Single sign-on → SAML → Basic SAML Configuration → Identifier`, kind: 'text' },
      { label: 'Reply URL (Assertion Consumer Service URL)', value: u.acs, where: `${ENT_APP} → Single sign-on → Basic SAML Configuration → Reply URL`, kind: 'url' },
      { label: 'Sign on URL (SP-initiated)', value: u.login, where: `${ENT_APP} → Single sign-on → Basic SAML Configuration → Sign on URL (optional)`, kind: 'url' },
      { label: 'Logout URL', value: u.slo, where: `${ENT_APP} → Single sign-on → Basic SAML Configuration → Logout Url`, kind: 'url' },
      { label: 'SP metadata (alternative to typing the values)', value: u.metadata, where: `${ENT_APP} → Single sign-on → Upload metadata file`, kind: 'download' },
      { label: 'App Federation Metadata Url (copy back into the lab)', value: '(copy from Entra)', where: `${ENT_APP} → Single sign-on → SAML Certificates → App Federation Metadata Url`, kind: 'text' },
    ],
  },
};

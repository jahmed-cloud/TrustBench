import { COMMON_OIDC_FIELDS, COMMON_SAML_FIELDS, type ProviderAdapter } from './types.ts';

// Keycloak runs in the optional "test" compose profile as an offline practice IdP.
// The browser reaches it on http://localhost:8180, the server on the backchannel http://keycloak:8080.

export const keycloak: ProviderAdapter = {
  id: 'keycloak',
  label: 'Keycloak (offline practice IdP)',
  description: 'Local Keycloak started with "docker compose --profile test up". Pre-configured realm "trustbench" with users, roles, OIDC and SAML clients.',
  oidc: {
    fields: [
      { key: 'baseUrl', label: 'Keycloak URL (as the browser sees it)', type: 'text', required: true },
      { key: 'backchannelOrigin', label: 'Backchannel URL (as the server sees it)', type: 'text' },
      { key: 'realm', label: 'Realm', type: 'text', required: true },
      ...COMMON_OIDC_FIELDS,
      { key: 'apiAudience', label: 'Lab API audience', type: 'text', placeholder: 'trustbench-api' },
      { key: 'apiScope', label: 'Lab API read scope', type: 'text', placeholder: 'Lab.Read' },
      { key: 'apiWriteScope', label: 'Lab API write scope', type: 'text', placeholder: 'Lab.Write' },
    ],
    // No offline_access here: Keycloak always issues a refresh token, and requesting offline_access turns the
    // login into an offline session, so there is no SSO session left for a silent re-login.
    defaults: { scopes: 'openid profile email', clientAuth: 'client_secret_post', responseMode: 'query', realm: 'trustbench' },
    issuer: (c) => `${c.baseUrl}/realms/${c.realm}`,
    discoveryUrl: (c) => `${c.backchannelOrigin || c.baseUrl}/realms/${c.realm}/.well-known/openid-configuration`,
    endSessionParams: (c, { idToken }): Record<string, string> => (idToken ? { id_token_hint: idToken } : { client_id: c.clientId }),
    labApi: (c) => ({
      issuers: [`${c.baseUrl}/realms/${c.realm}`],
      audiences: [c.apiAudience || 'trustbench-api'],
      jwksUri: `${c.backchannelOrigin || c.baseUrl}/realms/${c.realm}/protocol/openid-connect/certs`,
    }),
    capabilities: { obo: false, deviceCode: true, frontChannelLogout: true, graph: false, refreshUpscope: false },
    missing: (c) => [!c.baseUrl && 'baseUrl', !c.realm && 'realm', !c.clientId && 'clientId'].filter(Boolean) as string[],
    setup: (u) => [
      { label: 'Valid redirect URI', value: u.callback, where: 'Pre-configured in infra/keycloak/realm-trustbench.json (client trustbench-web)', kind: 'url' },
      { label: 'Front-channel logout URL', value: u.frontchannel, where: 'Pre-configured (client → Advanced → Front channel logout URL)', kind: 'url' },
      { label: 'Admin console', value: 'http://localhost:8180/admin/master/console/#/trustbench', where: 'Log in with the admin user from .env (KEYCLOAK_ADMIN_PASSWORD)', kind: 'url' },
    ],
  },
  saml: {
    fields: [
      { key: 'baseUrl', label: 'Keycloak URL (as the browser sees it)', type: 'text', required: true },
      { key: 'backchannelOrigin', label: 'Backchannel URL (as the server sees it)', type: 'text' },
      { key: 'realm', label: 'Realm', type: 'text', required: true },
      ...COMMON_SAML_FIELDS,
    ],
    defaults: {
      signAuthnRequest: false,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      disableRequestedAuthnContext: true,
      allowIdpInitiated: true,
      clockSkewSec: 120,
      roleAttribute: 'Role',
      groupAttribute: 'groups',
      realm: 'trustbench',
    },
    derive: (c) =>
      c.baseUrl && c.realm
        ? {
            entryPoint: `${c.baseUrl}/realms/${c.realm}/protocol/saml`,
            logoutUrl: `${c.baseUrl}/realms/${c.realm}/protocol/saml`,
            idpIssuer: `${c.baseUrl}/realms/${c.realm}`,
            metadataUrl: `${c.backchannelOrigin || c.baseUrl}/realms/${c.realm}/protocol/saml/descriptor`,
          }
        : {},
    roleAttribute: 'Role',
    groupAttribute: 'groups',
    emailAttributes: ['email', 'urn:oid:1.2.840.113549.1.9.1'],
    nameAttributes: ['name', 'displayName'],
    missing: (c) => [!c.baseUrl && 'baseUrl', !c.idpCert && 'idpCert (import metadata)'].filter(Boolean) as string[],
    setup: (u) => [
      { label: 'Client ID (= SP Entity ID)', value: u.entityId, where: 'Pre-configured SAML client in realm trustbench', kind: 'text' },
      { label: 'Assertion Consumer Service POST Binding URL', value: u.acs, where: 'Client → Advanced → Fine Grain SAML Endpoint Configuration', kind: 'url' },
      { label: 'Logout Service Redirect Binding URL', value: u.slo, where: 'Client → Advanced', kind: 'url' },
    ],
  },
};

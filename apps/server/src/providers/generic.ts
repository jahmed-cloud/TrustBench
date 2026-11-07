import { COMMON_OIDC_FIELDS, COMMON_SAML_FIELDS, type ProviderAdapter } from './types.ts';

// Any standards-compliant IdP (Okta, Ping, Auth0, ADFS, ...) until it gets its own adapter.
export const generic: ProviderAdapter = {
  id: 'generic',
  label: 'Generic OIDC / SAML IdP',
  description: 'Any standards-based identity provider. Enter the issuer (OIDC) or import metadata (SAML).',
  oidc: {
    fields: [
      { key: 'issuer', label: 'Issuer URL', type: 'text', required: true, help: 'Discovery is read from <issuer>/.well-known/openid-configuration' },
      ...COMMON_OIDC_FIELDS,
      { key: 'apiAudience', label: 'Lab API audience', type: 'text' },
      { key: 'apiScope', label: 'Lab API read scope', type: 'text' },
      { key: 'apiWriteScope', label: 'Lab API write scope', type: 'text' },
    ],
    defaults: { scopes: 'openid profile email offline_access', clientAuth: 'client_secret_post', responseMode: 'query' },
    issuer: (c) => (c.issuer ?? '').replace(/\/$/, ''),
    discoveryUrl: (c) => `${(c.issuer ?? '').replace(/\/$/, '')}/.well-known/openid-configuration`,
    endSessionParams: (c, { idToken }): Record<string, string> => (idToken ? { id_token_hint: idToken } : { client_id: c.clientId }),
    labApi: (c) => (c.apiAudience ? { issuers: [(c.issuer ?? '').replace(/\/$/, '')], audiences: [c.apiAudience] } : null),
    capabilities: { obo: false, deviceCode: true, frontChannelLogout: true, graph: false, refreshUpscope: false },
    missing: (c) => [!c.issuer && 'issuer', !c.clientId && 'clientId'].filter(Boolean) as string[],
    setup: (u) => [
      { label: 'Redirect URI', value: u.callback, where: 'IdP application settings → Sign-in redirect URIs', kind: 'url' },
      { label: 'Post-logout redirect URI', value: u.loggedOut, where: 'IdP application settings → Sign-out redirect URIs', kind: 'url' },
      { label: 'Front-channel logout URL', value: u.frontchannel, where: 'IdP application settings (if supported)', kind: 'url' },
    ],
  },
  saml: {
    fields: COMMON_SAML_FIELDS,
    defaults: {
      signAuthnRequest: false,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      disableRequestedAuthnContext: true,
      allowIdpInitiated: true,
      clockSkewSec: 120,
      roleAttribute: 'role',
      groupAttribute: 'groups',
    },
    derive: () => ({}),
    roleAttribute: 'role',
    groupAttribute: 'groups',
    emailAttributes: ['email', 'mail', 'urn:oid:0.9.2342.19200300.100.1.3'],
    nameAttributes: ['displayName', 'name', 'urn:oid:2.16.840.1.113730.3.1.241'],
    missing: (c) => [!c.entryPoint && 'entryPoint', !c.idpCert && 'idpCert'].filter(Boolean) as string[],
    setup: (u) => [
      { label: 'Audience / SP Entity ID', value: u.entityId, where: 'IdP SAML app settings', kind: 'text' },
      { label: 'ACS / Single sign-on URL', value: u.acs, where: 'IdP SAML app settings', kind: 'url' },
      { label: 'Single logout URL', value: u.slo, where: 'IdP SAML app settings', kind: 'url' },
      { label: 'SP metadata', value: u.metadata, where: 'Upload to the IdP if it supports metadata import', kind: 'download' },
    ],
  },
};

// Provider adapters isolate everything IdP-specific (endpoint shapes, claim names, logout parameters,
// where to click in the admin portal). Adding Okta = one new adapter file + labs/okta.

export type FieldDef = {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'select' | 'checkbox' | 'textarea' | 'number';
  help?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
};

export type OidcConnConfig = {
  tenantId?: string;
  baseUrl?: string;
  realm?: string;
  issuer?: string;
  backchannelOrigin?: string;
  clientId: string;
  clientAuth: 'client_secret_post' | 'client_secret_basic' | 'private_key_jwt' | 'none';
  clientSecret?: string;
  scopes: string;
  responseMode: 'query' | 'form_post';
  apiAppId?: string;
  apiAudience?: string;
  apiScope?: string;
  apiWriteScope?: string;
  apiClientSecret?: string;
};

export type SamlConnConfig = {
  tenantId?: string;
  appId?: string;
  baseUrl?: string;
  realm?: string;
  backchannelOrigin?: string;
  spEntityId: string;
  entryPoint?: string;
  logoutUrl?: string;
  idpIssuer?: string;
  idpCert?: string;
  metadataUrl?: string;
  nameIdFormat?: string;
  signAuthnRequest: boolean;
  wantAssertionsSigned: boolean;
  wantAuthnResponseSigned: boolean;
  disableRequestedAuthnContext: boolean;
  allowIdpInitiated: boolean;
  clockSkewSec: number;
  roleAttribute?: string;
  groupAttribute?: string;
};

export type SetupItem = { label: string; value: string; where: string; kind?: 'url' | 'text' | 'download' };

export type LabApiTrust = {
  issuers: string[];
  audiences: string[];
  jwksUri?: string;
  obo?: { tokenEndpoint: string; clientId: string; clientSecret: string; graphScope: string };
};

export interface ProviderAdapter {
  id: string;
  label: string;
  description: string;
  oidc: {
    fields: FieldDef[];
    defaults: Partial<OidcConnConfig>;
    issuer(c: OidcConnConfig): string;
    discoveryUrl(c: OidcConnConfig): string;
    endSessionParams(c: OidcConnConfig, ctx: { idToken?: string; claims: Record<string, unknown> }): Record<string, string>;
    labApi(c: OidcConnConfig): LabApiTrust | null;
    /** refreshUpscope: a refresh token can mint tokens for scopes/APIs not requested at sign-in (Entra multi-resource refresh tokens). */
    capabilities: { obo: boolean; deviceCode: boolean; frontChannelLogout: boolean; graph: boolean; refreshUpscope: boolean };
    missing(c: OidcConnConfig): string[];
    setup(urls: { callback: string; frontchannel: string; loggedOut: string; certDownload: string }, c: OidcConnConfig): SetupItem[];
  };
  saml: {
    fields: FieldDef[];
    defaults: Partial<SamlConnConfig>;
    derive(c: SamlConnConfig): Partial<Pick<SamlConnConfig, 'entryPoint' | 'logoutUrl' | 'idpIssuer' | 'metadataUrl'>>;
    roleAttribute: string;
    groupAttribute: string;
    emailAttributes: string[];
    nameAttributes: string[];
    missing(c: SamlConnConfig): string[];
    setup(urls: { acs: string; slo: string; login: string; metadata: string; entityId: string }, c: SamlConnConfig): SetupItem[];
  };
}

export const COMMON_OIDC_FIELDS: FieldDef[] = [
  { key: 'clientId', label: 'Client (application) ID', type: 'text', required: true },
  {
    key: 'clientAuth',
    label: 'Client authentication',
    type: 'select',
    options: [
      { value: 'client_secret_post', label: 'Client secret (POST body)' },
      { value: 'client_secret_basic', label: 'Client secret (HTTP Basic)' },
      { value: 'private_key_jwt', label: 'Certificate (private_key_jwt)' },
      { value: 'none', label: 'None (public client)' },
    ],
  },
  { key: 'clientSecret', label: 'Client secret', type: 'secret', help: 'Value (not the secret ID) from Certificates & secrets.' },
  { key: 'scopes', label: 'Sign-in scopes', type: 'text', help: 'Space separated. With Entra, offline_access is what gets you a refresh token. Keycloak issues one anyway; there offline_access asks for an offline session instead (no SSO cookie session).' },
  {
    key: 'responseMode',
    label: 'Response mode',
    type: 'select',
    options: [
      { value: 'query', label: 'query (code in URL)' },
      { value: 'form_post', label: 'form_post (code POSTed)' },
    ],
  },
];

export const COMMON_SAML_FIELDS: FieldDef[] = [
  { key: 'spEntityId', label: 'SP Entity ID (Identifier)', type: 'text', required: true },
  { key: 'metadataUrl', label: 'IdP federation metadata URL', type: 'text', help: 'Use "Import metadata" to fill the SSO URL, issuer and signing certificate.' },
  { key: 'entryPoint', label: 'IdP SSO URL (Login URL)', type: 'text' },
  { key: 'logoutUrl', label: 'IdP logout URL', type: 'text' },
  { key: 'idpIssuer', label: 'IdP Entity ID (expected Issuer)', type: 'text' },
  { key: 'idpCert', label: 'IdP signing certificate(s) (PEM or base64)', type: 'textarea' },
  {
    key: 'nameIdFormat',
    label: 'Requested NameID format',
    type: 'select',
    options: [
      { value: '', label: '(none - let the IdP decide)' },
      { value: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', label: 'emailAddress' },
      { value: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', label: 'persistent' },
      { value: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient', label: 'transient' },
      { value: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified', label: 'unspecified' },
    ],
  },
  { key: 'signAuthnRequest', label: 'Sign AuthnRequests', type: 'checkbox' },
  { key: 'wantAssertionsSigned', label: 'Require signed assertion', type: 'checkbox' },
  { key: 'wantAuthnResponseSigned', label: 'Require signed response', type: 'checkbox' },
  { key: 'disableRequestedAuthnContext', label: 'Omit RequestedAuthnContext', type: 'checkbox', help: 'Leave on for Entra ID; sending PasswordProtectedTransport causes AADSTS75011 for MFA/passwordless users.' },
  { key: 'allowIdpInitiated', label: 'Allow IdP-initiated SSO (unsolicited responses)', type: 'checkbox' },
  { key: 'clockSkewSec', label: 'Accepted clock skew (seconds)', type: 'number' },
  { key: 'roleAttribute', label: 'Role attribute name', type: 'text' },
  { key: 'groupAttribute', label: 'Group attribute name', type: 'text' },
];

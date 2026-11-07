// What TrustBench creates in Entra, as plain data. Pure functions only, so they are easy to test and to read:
// this file is the "answer key" for the manual Entra labs.
import { randomUUID } from 'node:crypto';
import { LAB_TAG, TEST_USER_MARKER, TEST_USER_PREFIX } from './graph.ts';

export const NAMES = { api: 'TrustBench - API', web: 'TrustBench - web', saml: 'TrustBench - SAML', scim: 'TrustBench - SCIM' } as const;
export type LabAppKey = keyof typeof NAMES;
export const SAML_TEMPLATE_ID = '8adf8e6e-67b2-4cf2-a259-e3dc5476c621'; // "Non-gallery application"
export const SAML_ENTITY_ID = 'urn:trustbench:sp:entra-saml';

export const USER_ROLES = [
  { value: 'Lab.Admin', displayName: 'Lab Admin', description: 'Full access to the lab protected area.' },
  { value: 'Lab.Editor', displayName: 'Lab Editor', description: 'Editor area.' },
  { value: 'Lab.Viewer', displayName: 'Lab Viewer', description: 'Read-only area.' },
] as const;
export type LabRole = (typeof USER_ROLES)[number]['value'];

export const TEST_USERS: Array<{ key: string; displayName: string; role: LabRole; department: string; jobTitle: string }> = [
  { key: 'admin', displayName: 'TrustBench Admin (test)', role: 'Lab.Admin', department: 'IT', jobTitle: 'Identity Administrator' },
  { key: 'editor', displayName: 'TrustBench Editor (test)', role: 'Lab.Editor', department: 'Marketing', jobTitle: 'Content Editor' },
  { key: 'viewer', displayName: 'TrustBench Viewer (test)', role: 'Lab.Viewer', department: 'Sales', jobTitle: 'Account Manager' },
];

type AppRole = { id: string; value: string | null; displayName: string; description: string; allowedMemberTypes: string[]; isEnabled: boolean };
type Scope = { id: string; value: string; type: string; isEnabled: boolean; adminConsentDisplayName: string; adminConsentDescription: string; userConsentDisplayName?: string; userConsentDescription?: string };

export function appRole(value: string, displayName: string, description: string, memberType: 'User' | 'Application', id: string = randomUUID()): AppRole {
  return { id, value, displayName, description, allowedMemberTypes: [memberType], isEnabled: true };
}

/** Keeps the IDs of roles/scopes that already exist (Entra refuses to change the ID of an enabled role). */
function mergeById<T extends { id: string; value: string | null }>(existing: T[] | undefined, wanted: T[]): T[] {
  const byValue = new Map((existing ?? []).filter((x) => x.value).map((x) => [x.value, x]));
  const merged = wanted.map((w) => ({ ...w, id: byValue.get(w.value)?.id ?? w.id }));
  const extra = (existing ?? []).filter((x) => !wanted.some((w) => w.value === x.value));
  return [...extra, ...merged];
}

export type GraphPermissionIds = { userRead: string; openid: string; profile: string; email: string; offline: string };

export function pickGraphPermissionIds(graphSp: { oauth2PermissionScopes?: Array<{ id: string; value: string }> }): GraphPermissionIds {
  const id = (v: string) => graphSp.oauth2PermissionScopes?.find((s) => s.value === v)?.id ?? '';
  const ids = { userRead: id('User.Read'), openid: id('openid'), profile: id('profile'), email: id('email'), offline: id('offline_access') };
  if (!ids.userRead || !ids.openid) throw new Error('Could not read the Microsoft Graph permission IDs.');
  return ids;
}

// ---------------------------------------------------------------- API app

export function apiAppBody(graphIds: GraphPermissionIds, existing?: { api?: { oauth2PermissionScopes?: Scope[] }; appRoles?: AppRole[] }) {
  const scopes: Scope[] = [
    { id: randomUUID(), value: 'Lab.Read', type: 'User', isEnabled: true, adminConsentDisplayName: 'Read lab data', adminConsentDescription: 'Read TrustBench data as the signed-in user.', userConsentDisplayName: 'Read lab data', userConsentDescription: 'Read TrustBench data on your behalf.' },
    { id: randomUUID(), value: 'Lab.Write', type: 'Admin', isEnabled: true, adminConsentDisplayName: 'Change lab data', adminConsentDescription: 'Change TrustBench data as the signed-in user.' },
  ];
  const roles = [appRole('Lab.Read.All', 'Read all lab data', 'App-only read access (client credentials).', 'Application'), appRole('Lab.Write.All', 'Write all lab data', 'App-only write access (client credentials).', 'Application')];
  return {
    displayName: NAMES.api,
    signInAudience: 'AzureADMyOrg',
    tags: [LAB_TAG],
    api: { requestedAccessTokenVersion: 2, oauth2PermissionScopes: mergeById(existing?.api?.oauth2PermissionScopes, scopes) },
    appRoles: mergeById(existing?.appRoles, roles),
    requiredResourceAccess: [{ resourceAppId: '00000003-0000-0000-c000-000000000000', resourceAccess: [{ id: graphIds.userRead, type: 'Scope' }] }],
  };
}

// ---------------------------------------------------------------- web (OIDC) app

export function webUrls(base: string) {
  return { callback: `${base}/oidc/entra/callback`, loggedOut: `${base}/oidc/entra/logged-out`, frontchannel: `${base}/oidc/entra/frontchannel-logout` };
}

export function webAppBody(
  base: string,
  graphIds: GraphPermissionIds,
  api: { appId: string; scopeIds: { read: string; write: string }; roleIds: { readAll: string } },
  opts: { existingRoles?: AppRole[]; certificate?: { keyId: string; base64Der: string; displayName: string } } = {},
) {
  const u = webUrls(base);
  const roles = USER_ROLES.map((r) => appRole(r.value, r.displayName, r.description, 'User'));
  return {
    displayName: NAMES.web,
    signInAudience: 'AzureADMyOrg',
    tags: [LAB_TAG],
    isFallbackPublicClient: true,
    groupMembershipClaims: 'SecurityGroup',
    web: { redirectUris: [u.callback, u.loggedOut], logoutUrl: u.frontchannel, implicitGrantSettings: { enableIdTokenIssuance: false, enableAccessTokenIssuance: false } },
    appRoles: mergeById(opts.existingRoles, roles),
    optionalClaims: { idToken: [{ name: 'email', essential: false }, { name: 'login_hint', essential: false }], accessToken: [], saml2Token: [] },
    requiredResourceAccess: [
      {
        resourceAppId: '00000003-0000-0000-c000-000000000000',
        resourceAccess: [graphIds.userRead, graphIds.openid, graphIds.profile, graphIds.email, graphIds.offline].filter(Boolean).map((id) => ({ id, type: 'Scope' })),
      },
      {
        resourceAppId: api.appId,
        resourceAccess: [
          { id: api.scopeIds.read, type: 'Scope' },
          { id: api.scopeIds.write, type: 'Scope' },
          { id: api.roleIds.readAll, type: 'Role' },
        ],
      },
    ],
    ...(opts.certificate ? { keyCredentials: [certificateCredential(opts.certificate, 'Verify')] } : {}),
  };
}

export function certificateCredential(c: { keyId: string; base64Der: string; displayName: string }, usage: 'Verify' | 'Encrypt') {
  return { keyId: c.keyId, type: 'AsymmetricX509Cert', usage, key: c.base64Der, displayName: c.displayName };
}

/** PEM certificate → base64 DER, the format Graph keyCredentials expect. */
export function pemToBase64Der(pem: string) {
  return pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
}

// ---------------------------------------------------------------- SAML enterprise app

export function samlUrls(base: string) {
  return { acs: `${base}/saml/entra-saml/acs`, slo: `${base}/saml/entra-saml/slo`, login: `${base}/saml/entra-saml/login` };
}

export function samlAppPatch(base: string, existingRoles: AppRole[] | undefined) {
  const u = samlUrls(base);
  const roles = USER_ROLES.map((r) => appRole(r.value, r.displayName, r.description, 'User'));
  return { identifierUris: [SAML_ENTITY_ID], web: { redirectUris: [u.acs], logoutUrl: u.slo }, appRoles: mergeById(existingRoles, roles), tags: [LAB_TAG] };
}

export function samlServicePrincipalPatch(base: string) {
  return {
    preferredSingleSignOnMode: 'saml',
    loginUrl: samlUrls(base).login,
    tags: [LAB_TAG, 'WindowsAzureActiveDirectoryCustomSingleSignOnApplication', 'WindowsAzureActiveDirectoryIntegratedApp'],
  };
}

export const servicePrincipalBody = (appId: string) => ({ appId, tags: [LAB_TAG, 'WindowsAzureActiveDirectoryIntegratedApp'] });

// ---------------------------------------------------------------- consent

/** What "Grant admin consent" does: one delegated grant per resource, one app role assignment per application permission. */
export function consentPlan(app: { requiredResourceAccess?: Array<{ resourceAppId: string; resourceAccess: Array<{ id: string; type: string }> }> }) {
  return (app.requiredResourceAccess ?? []).map((r) => ({
    resourceAppId: r.resourceAppId,
    scopeIds: r.resourceAccess.filter((a) => a.type === 'Scope').map((a) => a.id),
    roleIds: r.resourceAccess.filter((a) => a.type === 'Role').map((a) => a.id),
  }));
}

// ---------------------------------------------------------------- test users

export function generatePassword() {
  // 16 chars from 4 classes, avoiding look-alikes; meets the Entra complexity rules.
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!#%+=?@'];
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b, i) => {
    const set = sets[i < 4 ? i : b % sets.length]!;
    return set[b % set.length];
  });
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i]! % (i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

export function testUserUpn(key: string, domain: string) {
  return `${TEST_USER_PREFIX}${key}@${domain}`;
}

export function testUserBody(u: { key: string; displayName: string; department: string; jobTitle: string }, domain: string, password: string) {
  return {
    accountEnabled: true,
    displayName: u.displayName,
    mailNickname: `${TEST_USER_PREFIX}${u.key}`,
    userPrincipalName: testUserUpn(u.key, domain),
    companyName: TEST_USER_MARKER,
    department: u.department,
    jobTitle: u.jobTitle,
    usageLocation: 'US',
    passwordProfile: { password, forceChangePasswordNextSignIn: false },
  };
}

// ---------------------------------------------------------------- portal links

export const portal = {
  appRegistration: (appId: string) => `https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/${appId}`,
  enterpriseApp: (spId: string, appId: string) => `https://entra.microsoft.com/#view/Microsoft_AAD_IAM/ManagedAppMenuBlade/~/Overview/objectId/${spId}/appId/${appId}`,
  user: (id: string) => `https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserProfileMenuBlade/~/overview/userId/${id}`,
  myAppsLaunch: (appId: string, tenantId: string) => `https://launcher.myapps.microsoft.com/api/signin/${appId}?tenantId=${tenantId}`,
};

// Changes you can make to the TrustBench apps in Entra from the GUI, and the break-it drills built on them.
// Every write goes through a guard (tagged app / service principal) and is written to the trace.
import { cfg } from '../config.ts';
import { getConnection, updateConfig } from '../connections.ts';
import { invalidateOidc } from '../oidc/client.ts';
import { importSamlMetadata } from '../saml/routes.ts';
import { scimToken, tunnelInfo } from '../scim/routes.ts';
import { trace } from '../trace.ts';
import { adminStatus, adminTenantId, adminUserId, hasScope } from './auth.ts';
import { NAMES, SAML_ENTITY_ID, certificateCredential, pemToBase64Der, portal, samlUrls, webUrls } from './blueprint.ts';
import { GraphError, assertLabApp, assertLabServicePrincipal, eventual, graph, graphList, pause, transportFetch } from './graph.ts';
import { ensureAssignment, labObjects, testUsers, writeLabObjects, type LabObjects } from './setup.ts';
import { clientCert } from '../oidc/client.ts';
import { spCerts } from '../saml/sp.ts';

export type AppKey = 'web' | 'api' | 'saml' | 'scim';

function requireObjects(): LabObjects {
  const o = labObjects();
  if (!o?.web || !o.saml || !o.api) throw Object.assign(new Error('TrustBench is not set up in Entra yet. Run "Set up everything" first.'), { status: 400 });
  return o;
}

function ref(o: LabObjects, app: AppKey) {
  const r = (o as any)[app] as { appId: string; objectId: string; servicePrincipalId?: string } | undefined;
  if (!r) throw Object.assign(new Error(`The ${app} app is not part of this setup.`), { status: 400 });
  return r;
}

const WRONG_IDENTIFIER = 'urn:trustbench:sp:wrong-identifier';

function logChange(app: AppKey, summary: string, payload?: unknown) {
  trace({ protocol: 'entra-admin', step: 'entra.change', connection: app === 'saml' ? 'entra-saml' : 'entra', level: 'success', summary, payload });
}

// ---------------------------------------------------------------- read state

async function safe<T>(p: Promise<T>): Promise<T | { error: string }> {
  try {
    return await p;
  } catch (e: any) {
    return { error: e instanceof GraphError && e.status === 404 ? 'Not found in Entra (deleted outside TrustBench?)' : e.message };
  }
}

export async function listAssignments(spId: string) {
  const [sp, items] = await Promise.all([graph('GET', `/servicePrincipals/${spId}?$select=id,appRoles`, undefined, { quiet: true }), graphList<any>(`/servicePrincipals/${spId}/appRoleAssignedTo?$top=999`, { quiet: true })]);
  const roleName = (id: string) => sp.appRoles?.find((r: any) => r.id === id)?.value ?? (id === '00000000-0000-0000-0000-000000000000' ? 'Default access' : id);
  return items.map((a) => ({ id: a.id, principalId: a.principalId, principalDisplayName: a.principalDisplayName, principalType: a.principalType, appRoleId: a.appRoleId, role: roleName(a.appRoleId), me: a.principalId === adminUserId() }));
}

export async function labState() {
  const core = await labCore();
  if (!core.setUp) return core;
  return { ...core, drills: ENTRA_DRILLS.map((d) => ({ id: d.id, app: d.app, label: d.label, expect: d.expect, explain: d.explain, test: d.test, broken: safeBroken(d, core) })) };
}

/** Live settings of the TrustBench apps, read from Graph (no drills, so the drill checks can use it). */
async function labCore() {
  const o = labObjects();
  if (!o?.web) return { setUp: false as const };
  const base = cfg().publicBaseUrl;
  const wu = webUrls(base);
  const su = samlUrls(base);
  const [webApp, webSp, apiApp, samlApp, samlSp, webAssign, samlAssign] = await Promise.all([
    safe(graph('GET', `/applications/${o.web.objectId}?$select=id,appId,displayName,web,isFallbackPublicClient,groupMembershipClaims,optionalClaims,passwordCredentials,keyCredentials`, undefined, { quiet: true })),
    safe(graph('GET', `/servicePrincipals/${o.web.servicePrincipalId}?$select=id,appRoleAssignmentRequired,accountEnabled`, undefined, { quiet: true })),
    safe(graph('GET', `/applications/${o.api!.objectId}?$select=id,appId,api,identifierUris,passwordCredentials`, undefined, { quiet: true })),
    safe(graph('GET', `/applications/${o.saml!.objectId}?$select=id,appId,identifierUris,web,tokenEncryptionKeyId,keyCredentials`, undefined, { quiet: true })),
    safe(graph('GET', `/servicePrincipals/${o.saml!.servicePrincipalId}?$select=id,appRoleAssignmentRequired,accountEnabled,preferredTokenSigningKeyThumbprint,keyCredentials`, undefined, { quiet: true })),
    safe(listAssignments(o.web.servicePrincipalId!)),
    safe(listAssignments(o.saml!.servicePrincipalId)),
  ]);
  const ok = (x: any) => x && !('error' in x);
  const webConn = getConnection('entra');
  const web = ok(webApp)
    ? {
        redirectUri: (webApp as any).web?.redirectUris?.includes(wu.callback) ?? false,
        frontChannelLogout: (webApp as any).web?.logoutUrl === wu.frontchannel,
        publicClient: !!(webApp as any).isFallbackPublicClient,
        groupClaims: (webApp as any).groupMembershipClaims ?? 'None',
        optionalClaims: ((webApp as any).optionalClaims?.idToken ?? []).map((c: any) => c.name),
        secrets: ((webApp as any).passwordCredentials ?? []).map((p: any) => ({ keyId: p.keyId, displayName: p.displayName, endDateTime: p.endDateTime, inUse: p.keyId === o.web!.secretKeyId })),
        certificateUploaded: ((webApp as any).keyCredentials ?? []).some((k: any) => k.keyId === o.web!.certKeyId),
        clientAuth: (webConn?.config as any)?.clientAuth ?? 'client_secret_post',
      }
    : null;
  const webSpState = ok(webSp) ? { assignmentRequired: !!(webSp as any).appRoleAssignmentRequired, enabled: (webSp as any).accountEnabled !== false } : null;
  const saml = ok(samlApp)
    ? {
        identifier: (samlApp as any).identifierUris?.[0] ?? '',
        identifierCorrect: (samlApp as any).identifierUris?.includes(SAML_ENTITY_ID) ?? false,
        replyUrl: (samlApp as any).web?.redirectUris?.[0] ?? '',
        replyCorrect: (samlApp as any).web?.redirectUris?.includes(su.acs) ?? false,
        tokenEncryption: !!(samlApp as any).tokenEncryptionKeyId,
      }
    : null;
  const samlSpState = ok(samlSp) ? { assignmentRequired: !!(samlSp as any).appRoleAssignmentRequired, enabled: (samlSp as any).accountEnabled !== false, signingThumbprint: (samlSp as any).preferredTokenSigningKeyThumbprint, signingCerts: ((samlSp as any).keyCredentials ?? []).filter((k: any) => k.usage === 'Verify').length } : null;
  const tenant = o.tenantId;
  const state = {
    setUp: true as const,
    tenantId: tenant,
    createdAt: o.createdAt,
    createdBy: o.createdBy,
    apps: {
      web: { name: NAMES.web, ...o.web, secret: undefined, portal: { registration: portal.appRegistration(o.web.appId), enterprise: portal.enterpriseApp(o.web.servicePrincipalId!, o.web.appId) }, settings: web && webSpState ? { ...web, ...webSpState } : null, error: (webApp as any)?.error ?? (webSp as any)?.error, assignments: ok(webAssign) ? webAssign : [] },
      api: { name: NAMES.api, ...o.api, secret: undefined, portal: { registration: portal.appRegistration(o.api!.appId) }, settings: ok(apiApp) ? { tokenVersion: (apiApp as any).api?.requestedAccessTokenVersion ?? 1, identifierUri: (apiApp as any).identifierUris?.[0] } : null, error: (apiApp as any)?.error },
      saml: { name: NAMES.saml, ...o.saml, portal: { registration: portal.appRegistration(o.saml!.appId), enterprise: portal.enterpriseApp(o.saml!.servicePrincipalId, o.saml!.appId), myApps: portal.myAppsLaunch(o.saml!.appId, tenant) }, settings: saml && samlSpState ? { ...saml, ...samlSpState } : null, error: (samlApp as any)?.error ?? (samlSp as any)?.error, assignments: ok(samlAssign) ? samlAssign : [] },
      scim: o.scim ? { name: NAMES.scim, ...o.scim, portal: { enterprise: portal.enterpriseApp(o.scim.servicePrincipalId, o.scim.appId) } } : null,
    },
    testUsers: testUsers().map((u) => ({ ...u, portal: portal.user(u.id) })),
  };
  return state;
}

type LabStateCore = Exclude<Awaited<ReturnType<typeof labCore>>, { setUp: false }>;

function safeBroken(d: Drill, s: LabStateCore): boolean {
  try {
    return d.isBroken(s);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- settings changes

export const SETTING_KEYS = {
  web: ['redirectUri', 'frontChannelLogout', 'publicClient', 'groupClaims', 'optionalClaims', 'assignmentRequired', 'enabled'],
  api: ['tokenVersion'],
  saml: ['identifier', 'replyUrl', 'tokenEncryption', 'assignmentRequired', 'enabled'],
} as const;

const GROUP_CLAIMS = ['None', 'SecurityGroup', 'All', 'ApplicationGroup', 'DirectoryRole'];
const OPTIONAL_CLAIMS = ['email', 'login_hint', 'family_name', 'given_name', 'upn', 'ctry', 'tenant_ctry', 'xms_pl', 'auth_time', 'acct', 'sid', 'ipaddr'];

function webForPatch(web: any, changes: Record<string, unknown>) {
  return { homePageUrl: web?.homePageUrl ?? null, logoutUrl: web?.logoutUrl ?? null, redirectUris: web?.redirectUris ?? [], implicitGrantSettings: web?.implicitGrantSettings ?? { enableIdTokenIssuance: false, enableAccessTokenIssuance: false }, ...changes };
}

export async function applySetting(app: AppKey, key: string, value: unknown) {
  const o = requireObjects();
  const r = ref(o, app);
  const base = cfg().publicBaseUrl;
  const allowed = (SETTING_KEYS as any)[app] as readonly string[] | undefined;
  if (!allowed?.includes(key)) throw Object.assign(new Error(`Unknown setting ${app}.${key}`), { status: 400 });

  // Service principal (enterprise app) settings
  if (key === 'assignmentRequired' || key === 'enabled') {
    await assertLabServicePrincipal(r.servicePrincipalId!);
    const body = key === 'assignmentRequired' ? { appRoleAssignmentRequired: !!value } : { accountEnabled: !!value };
    await graph('PATCH', `/servicePrincipals/${r.servicePrincipalId}`, body);
    logChange(app, `${NAMES[app]}: ${key === 'assignmentRequired' ? `Assignment required = ${value ? 'Yes' : 'No'}` : `Enabled for users to sign in = ${value ? 'Yes' : 'No'}`}`, body);
    return;
  }

  await assertLabApp(r.objectId);
  const path = `/applications/${r.objectId}`;
  let body: Record<string, unknown>;
  let summary: string;
  if (app === 'web') {
    const u = webUrls(base);
    const cur = await graph('GET', `${path}?$select=web,optionalClaims`, undefined, { quiet: true });
    switch (key) {
      case 'redirectUri': {
        const uris = new Set<string>(cur.web?.redirectUris ?? []);
        if (value) uris.add(u.callback);
        else uris.delete(u.callback);
        body = { web: webForPatch(cur.web, { redirectUris: [...uris] }) };
        summary = value ? `Redirect URI ${u.callback} registered` : `Redirect URI ${u.callback} removed (next sign-in: AADSTS50011)`;
        break;
      }
      case 'frontChannelLogout':
        body = { web: webForPatch(cur.web, { logoutUrl: value ? u.frontchannel : null }) };
        summary = `Front-channel logout URL ${value ? 'set' : 'cleared'}`;
        break;
      case 'publicClient':
        body = { isFallbackPublicClient: !!value };
        summary = `Allow public client flows = ${value ? 'Yes' : 'No'}`;
        break;
      case 'groupClaims': {
        const v = String(value);
        if (!GROUP_CLAIMS.includes(v)) throw Object.assign(new Error(`groupClaims must be one of ${GROUP_CLAIMS.join(', ')}`), { status: 400 });
        body = { groupMembershipClaims: v };
        summary = `Groups claim = ${v}`;
        break;
      }
      case 'optionalClaims': {
        const names = (Array.isArray(value) ? value : []).map(String).filter((n) => OPTIONAL_CLAIMS.includes(n));
        body = { optionalClaims: { idToken: names.map((name) => ({ name, essential: false })), accessToken: cur.optionalClaims?.accessToken ?? [], saml2Token: cur.optionalClaims?.saml2Token ?? [] } };
        summary = `Optional ID token claims = ${names.join(', ') || '(none)'}`;
        break;
      }
      default:
        throw new Error(key);
    }
  } else if (app === 'api') {
    const v = Number(value) === 1 ? 1 : 2;
    const cur = await graph('GET', `${path}?$select=api`, undefined, { quiet: true });
    body = { api: { ...cur.api, requestedAccessTokenVersion: v } };
    summary = `API access token version = v${v}.0 (issuer ${v === 2 ? 'login.microsoftonline.com/{tenant}/v2.0' : 'sts.windows.net/{tenant}/'})`;
  } else {
    const su = samlUrls(base);
    switch (key) {
      case 'identifier':
        body = { identifierUris: [value === 'wrong' ? WRONG_IDENTIFIER : SAML_ENTITY_ID] };
        summary = value === 'wrong' ? `Identifier changed to ${WRONG_IDENTIFIER} (next sign-in: AADSTS700016)` : `Identifier restored to ${SAML_ENTITY_ID}`;
        break;
      case 'replyUrl': {
        const cur = await graph('GET', `${path}?$select=web`, undefined, { quiet: true });
        body = { web: webForPatch(cur.web, { redirectUris: [value === 'wrong' ? `${su.acs}-wrong` : su.acs] }) };
        summary = value === 'wrong' ? 'Reply URL changed to a wrong ACS (next sign-in: AADSTS50011)' : `Reply URL restored to ${su.acs}`;
        break;
      }
      case 'tokenEncryption': {
        let keyId = o.saml!.encryptionKeyId;
        const cur = await graph('GET', `${path}?$select=keyCredentials`, undefined, { quiet: true });
        if (value && (!keyId || !(cur.keyCredentials ?? []).some((k: any) => k.keyId === keyId))) {
          keyId = crypto.randomUUID();
          const enc = spCerts('entra-saml').encryption;
          await graph('PATCH', path, { keyCredentials: [certificateCredential({ keyId, base64Der: pemToBase64Der(enc.certPem), displayName: 'CN=trustbench-entra-saml-sp-encryption' }, 'Encrypt')] });
          writeLabObjects({ ...o, saml: { ...o.saml!, encryptionKeyId: keyId } });
        }
        body = { tokenEncryptionKeyId: value ? keyId : null };
        summary = value ? 'SAML token encryption ON: assertions arrive as EncryptedAssertion, decrypted with the TrustBench SP key' : 'SAML token encryption OFF';
        break;
      }
      default:
        throw new Error(key);
    }
  }
  await graph('PATCH', path, body);
  logChange(app, `${NAMES[app]}: ${summary}`, body);
}

// ---------------------------------------------------------------- role assignments

export async function addAssignment(app: AppKey, principalId: string, role: string | null) {
  const r = ref(requireObjects(), app);
  await assertLabServicePrincipal(r.servicePrincipalId!);
  const out = await ensureAssignment(r.servicePrincipalId!, principalId, role);
  logChange(app, `${NAMES[app]}: ${principalId === adminUserId() ? 'you' : principalId} → ${role ?? 'Default access'} (${out})`);
  return out;
}

export async function removeAssignment(app: AppKey, assignmentId: string) {
  const r = ref(requireObjects(), app);
  await assertLabServicePrincipal(r.servicePrincipalId!);
  await graph('DELETE', `/servicePrincipals/${r.servicePrincipalId}/appRoleAssignedTo/${assignmentId}`);
  logChange(app, `${NAMES[app]}: assignment ${assignmentId} removed`);
}

/** "Make me Viewer": removes your assignments on the app, then adds the chosen role (or none). */
export async function setMyRole(app: AppKey, role: string | null) {
  const r = ref(requireObjects(), app);
  await assertLabServicePrincipal(r.servicePrincipalId!);
  const me = adminUserId();
  for (const a of await listAssignments(r.servicePrincipalId!)) if (a.principalId === me) await graph('DELETE', `/servicePrincipals/${r.servicePrincipalId}/appRoleAssignedTo/${a.id}`);
  if (role) await ensureAssignment(r.servicePrincipalId!, me, role);
  logChange(app, `${NAMES[app]}: your role is now ${role ?? 'nothing (unassigned)'}. Sign in again (prompt=login) to get a token with the new roles.`);
}

export async function searchDirectory(kind: 'users' | 'groups', q: string) {
  const term = q.replace(/["\\]/g, '').trim();
  if (term.length < 2) return [];
  const search = kind === 'users' ? `"displayName:${term}" OR "userPrincipalName:${term}"` : `"displayName:${term}"`;
  const select = kind === 'users' ? 'id,displayName,userPrincipalName,accountEnabled' : 'id,displayName,securityEnabled,mailEnabled';
  const r = await graph('GET', `/${kind}?$search=${encodeURIComponent(search)}&$select=${select}&$top=15`, undefined, { ...eventual, quiet: true });
  return r?.value ?? [];
}

// ---------------------------------------------------------------- secrets and certificates

/** Adds a new client secret, switches TrustBench to it, then removes the older secrets. */
export async function rotateSecret(app: 'web' | 'api' = 'web') {
  const o = requireObjects();
  const r = ref(o, app);
  await assertLabApp(r.objectId);
  const end = new Date(Date.now() + 365 * 86400_000).toISOString();
  const created = await graph('POST', `/applications/${r.objectId}/addPassword`, { passwordCredential: { displayName: `trustbench ${app} (rotated ${new Date().toISOString().slice(0, 10)})`, endDateTime: end } });
  const cur = await graph('GET', `/applications/${r.objectId}?$select=passwordCredentials`, undefined, { quiet: true });
  for (const p of cur.passwordCredentials ?? []) if (p.keyId !== created.keyId) await graph('POST', `/applications/${r.objectId}/removePassword`, { keyId: p.keyId });
  if (app === 'web') {
    updateConfig('entra', { clientSecret: created.secretText });
    writeLabObjects({ ...o, web: { ...o.web!, secret: created.secretText, secretKeyId: created.keyId } });
  } else {
    updateConfig('entra', { apiClientSecret: created.secretText });
    writeLabObjects({ ...o, api: { ...o.api!, secret: created.secretText } });
  }
  invalidateOidc('entra');
  logChange(app, `${NAMES[app]}: client secret rotated (new keyId ${created.keyId}, expires ${end.slice(0, 10)}); older secrets removed. A new secret can take a few seconds to work.`);
  return { keyId: created.keyId, endDateTime: end };
}

/** Drill: delete the secret TrustBench uses from Entra, but keep TrustBench's copy → AADSTS7000215. */
async function expireSecret() {
  const o = requireObjects();
  await assertLabApp(o.web!.objectId);
  if (!o.web!.secretKeyId) throw new Error('Unknown secret keyId - rotate the secret once first.');
  await graph('POST', `/applications/${o.web!.objectId}/removePassword`, { keyId: o.web!.secretKeyId });
  logChange('web', `${NAMES.web}: the client secret TrustBench uses was deleted in Entra (next code redemption: AADSTS7000215)`);
}

/** Switches the entra connection between client secret and certificate (private_key_jwt). */
export async function useCertificate(on: boolean) {
  const o = requireObjects();
  if (on) {
    await assertLabApp(o.web!.objectId);
    const cur = await graph('GET', `/applications/${o.web!.objectId}?$select=keyCredentials`, undefined, { quiet: true });
    if (!(cur.keyCredentials ?? []).some((k: any) => k.keyId === o.web!.certKeyId)) {
      const cert = clientCert('entra');
      const keyId = crypto.randomUUID();
      await graph('PATCH', `/applications/${o.web!.objectId}`, { keyCredentials: [certificateCredential({ keyId, base64Der: pemToBase64Der(cert.certPem), displayName: `CN=trustbench-entra-client (${cert.info.thumbprint.slice(0, 8)})` }, 'Verify')] });
      writeLabObjects({ ...o, web: { ...o.web!, certKeyId: keyId } });
    }
  }
  updateConfig('entra', { clientAuth: on ? 'private_key_jwt' : 'client_secret_post' });
  invalidateOidc('entra');
  logChange('web', on ? `${NAMES.web}: TrustBench now authenticates with its certificate (private_key_jwt, x5t header)` : `${NAMES.web}: TrustBench now authenticates with the client secret`);
}

/** Adds a new SAML signing certificate, makes it active and re-imports the metadata. */
export async function rolloverSamlSigning() {
  const o = requireObjects();
  await assertLabServicePrincipal(o.saml!.servicePrincipalId);
  const end = new Date(Date.now() + 2 * 365 * 86400_000).toISOString();
  const c = await graph('POST', `/servicePrincipals/${o.saml!.servicePrincipalId}/addTokenSigningCertificate`, { displayName: `CN=TrustBench SAML signing ${new Date().toISOString().slice(0, 10)}`, endDateTime: end });
  await graph('PATCH', `/servicePrincipals/${o.saml!.servicePrincipalId}`, { preferredTokenSigningKeyThumbprint: c.thumbprint });
  let imported = false;
  for (let i = 0; i < 6 && !imported; i++) {
    try {
      await importSamlMetadata('entra-saml', {}, transportFetch());
      imported = true;
    } catch {
      await pause(5000);
    }
  }
  logChange('saml', `${NAMES.saml}: new signing certificate ${c.thumbprint} is active${imported ? '; metadata re-imported' : '; re-import the metadata on Connections → entra-saml'}`);
  return { thumbprint: c.thumbprint, metadataImported: imported };
}

// ---------------------------------------------------------------- SCIM provisioning job

export async function scimStatus() {
  const o = labObjects();
  if (!o?.scim?.jobId) return { configured: false };
  const j = await graph('GET', `/servicePrincipals/${o.scim.servicePrincipalId}/synchronization/jobs/${o.scim.jobId}`, undefined, { quiet: true });
  return { configured: true, status: j.status?.code, lastExecution: j.status?.lastExecution, quarantine: j.status?.quarantine, steadyStateLastAchievedTime: j.status?.steadyStateLastAchievedTime, schedule: j.schedule };
}

export async function scimAction(action: 'start' | 'pause' | 'restart' | 'sync-secrets') {
  const o = labObjects();
  if (!o?.scim?.jobId) throw Object.assign(new Error('SCIM provisioning is not configured. Run setup with SCIM ticked (tunnel running).'), { status: 400 });
  const sp = o.scim.servicePrincipalId;
  await assertLabServicePrincipal(sp);
  const job = `/servicePrincipals/${sp}/synchronization/jobs/${o.scim.jobId}`;
  if (action === 'sync-secrets') {
    const t = await tunnelInfo();
    if (!t.running) throw Object.assign(new Error('The tunnel is not running (docker compose --profile tunnel up -d).'), { status: 400 });
    await graph('PUT', `/servicePrincipals/${sp}/synchronization/secrets`, { value: [{ key: 'BaseAddress', value: t.scimUrl }, { key: 'SecretToken', value: scimToken() }] });
  } else if (action === 'restart') await graph('POST', `${job}/restart`, { criteria: { resetScope: 'Watermark, Escrows, QuarantineState' } });
  else await graph('POST', `${job}/${action}`);
  trace({ protocol: 'entra-admin', step: 'entra.scim', connection: 'entra-provisioning', level: 'success', summary: `SCIM provisioning job: ${action}` });
  return scimStatus();
}

// ---------------------------------------------------------------- drills

type Drill = {
  id: string;
  app: AppKey;
  label: string;
  expect: string;
  explain: string;
  test: string;
  isBroken: (s: LabStateCore) => boolean;
  breakIt: () => Promise<void>;
  fixIt: () => Promise<void>;
};

const webS = (s: LabStateCore) => s.apps.web.settings!;
const samlS = (s: LabStateCore) => s.apps.saml.settings!;
const meAssigned = (list: Array<{ me: boolean }>) => list.some((a) => a.me);

export const ENTRA_DRILLS: Drill[] = [
  {
    id: 'web-redirect',
    app: 'web',
    label: 'Remove the redirect URI',
    expect: 'AADSTS50011',
    explain: 'The redirect_uri in the authorize request must exactly match a URI registered on the app (scheme, host, port, path, trailing slash).',
    test: '/oidc/entra/login',
    isBroken: (s) => !webS(s).redirectUri,
    breakIt: () => applySetting('web', 'redirectUri', false),
    fixIt: () => applySetting('web', 'redirectUri', true),
  },
  {
    id: 'web-assignment',
    app: 'web',
    label: 'Require assignment and unassign yourself',
    expect: 'AADSTS50105',
    explain: 'With "Assignment required" on, only users (or members of groups) assigned to the enterprise app can sign in.',
    test: '/oidc/entra/login?prompt=login',
    isBroken: (s) => webS(s).assignmentRequired && !meAssigned(s.apps.web.assignments as any),
    breakIt: async () => {
      await setMyRole('web', null);
      await applySetting('web', 'assignmentRequired', true);
    },
    fixIt: async () => {
      await setMyRole('web', 'Lab.Admin');
      await applySetting('web', 'assignmentRequired', false);
    },
  },
  {
    id: 'web-secret',
    app: 'web',
    label: 'Expire the client secret',
    expect: 'AADSTS7000215',
    explain: 'Sign-in reaches the callback, then the code redemption fails: the secret TrustBench sends no longer exists on the app. Fix = rotate the secret.',
    test: '/oidc/entra/login',
    isBroken: (s) => webS(s).clientAuth !== 'private_key_jwt' && !webS(s).secrets.some((x: any) => x.inUse),
    breakIt: expireSecret,
    fixIt: async () => {
      await rotateSecret('web');
    },
  },
  {
    id: 'web-disabled',
    app: 'web',
    label: 'Disable sign-in for the app',
    expect: 'AADSTS7000112',
    explain: '"Enabled for users to sign in" = No on the enterprise app blocks every sign-in, including admins.',
    test: '/oidc/entra/login',
    isBroken: (s) => !webS(s).enabled,
    breakIt: () => applySetting('web', 'enabled', false),
    fixIt: () => applySetting('web', 'enabled', true),
  },
  {
    id: 'web-public-client',
    app: 'web',
    label: 'Turn off public client flows',
    expect: 'AADSTS7000218 (device code)',
    explain: 'Device code without a client secret needs "Allow public client flows". Without it Entra demands a client_assertion or client_secret.',
    test: '/test/oauth2?conn=entra',
    isBroken: (s) => !webS(s).publicClient,
    breakIt: () => applySetting('web', 'publicClient', false),
    fixIt: () => applySetting('web', 'publicClient', true),
  },
  {
    id: 'saml-identifier',
    app: 'saml',
    label: 'Change the Identifier (Entity ID)',
    expect: 'AADSTS700016',
    explain: 'The Issuer in the AuthnRequest must match an Identifier on the enterprise app.',
    test: '/saml/entra-saml/login',
    isBroken: (s) => !samlS(s).identifierCorrect,
    breakIt: () => applySetting('saml', 'identifier', 'wrong'),
    fixIt: () => applySetting('saml', 'identifier', 'correct'),
  },
  {
    id: 'saml-reply',
    app: 'saml',
    label: 'Change the Reply URL (ACS)',
    expect: 'AADSTS50011',
    explain: 'The AssertionConsumerServiceURL in the request must match a Reply URL on the app.',
    test: '/saml/entra-saml/login',
    isBroken: (s) => !samlS(s).replyCorrect,
    breakIt: () => applySetting('saml', 'replyUrl', 'wrong'),
    fixIt: () => applySetting('saml', 'replyUrl', 'correct'),
  },
  {
    id: 'saml-assignment',
    app: 'saml',
    label: 'Require assignment and unassign yourself',
    expect: 'AADSTS50105',
    explain: 'Same rule as OIDC: the enterprise app decides who may sign in, whatever the protocol.',
    test: '/saml/entra-saml/login?forceAuthn=1',
    isBroken: (s) => samlS(s).assignmentRequired && !meAssigned(s.apps.saml.assignments as any),
    breakIt: async () => {
      await setMyRole('saml', null);
      await applySetting('saml', 'assignmentRequired', true);
    },
    fixIt: async () => {
      await setMyRole('saml', 'Lab.Admin');
      await applySetting('saml', 'assignmentRequired', false);
    },
  },
];

export async function setDrill(id: string, broken: boolean) {
  const d = ENTRA_DRILLS.find((x) => x.id === id);
  if (!d) throw Object.assign(new Error(`Unknown drill ${id}`), { status: 404 });
  await (broken ? d.breakIt() : d.fixIt());
  trace({ protocol: 'entra-admin', step: broken ? 'entra.drill.break' : 'entra.drill.fix', connection: d.app === 'saml' ? 'entra-saml' : 'entra', level: broken ? 'warn' : 'success', summary: `${broken ? 'Drill on' : 'Drill fixed'}: ${d.label}${broken ? ` - expect ${d.expect} on the next sign-in` : ''}`, payload: { id, expect: d.expect, test: d.test } });
}

/** Re-applies the healthy state for every drill (used by Repair). */
export async function fixAllDrills() {
  for (const d of ENTRA_DRILLS) await d.fixIt().catch(() => undefined);
}

export function tenantForLinks() {
  return adminTenantId();
}

// ---------------------------------------------------------------- preflight

const ROLE = {
  globalAdmin: '62e90394-69f5-4237-9190-012177145e10',
  appAdmin: '9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3',
  cloudAppAdmin: '158c047a-c907-4556-b7ef-446551a6b5f7',
  privRoleAdmin: 'e8611ab8-c189-46e8-94e1-60213ab1f814',
  userAdmin: 'fe930be7-5e62-47db-91af-98c3a49a38b1',
  groupsAdmin: 'fdd7a751-b60b-444a-984c-02652fe8fa1c',
  hybridAdmin: '8ac3fc64-6eca-42ea-9e69-59f4c7b60eb2',
  reportsReader: '4a5d8f65-41da-4de4-8968-e035b65339cf',
  securityReader: '5d6b6bb7-de71-4623-b4af-96380a352509',
  securityAdmin: '194ae4cb-b126-40b2-bd5b-6091b380977d',
  globalReader: 'f2ef992c-3afb-46b9-b7cf-a126ee74c451',
  caAdmin: 'b1be1c3e-b65d-4f19-8427-f6fa0d97feb9',
};

export type FeatureCheck = { id: string; label: string; status: 'ok' | 'maybe' | 'no'; need: string; detail: string };

/** What the signed-in admin can do: tenant, directory roles and the Graph permissions in the token. */
export async function preflight() {
  const admin = adminStatus();
  if (!admin.signedIn) throw Object.assign(new Error('No Entra admin is signed in.'), { status: 401 });
  const [org, me, roles] = await Promise.all([
    graph('GET', '/organization?$select=id,displayName,verifiedDomains', undefined, { quiet: true }),
    graph('GET', '/me?$select=id,displayName,userPrincipalName', undefined, { quiet: true }),
    graphList<any>('/me/memberOf/microsoft.graph.directoryRole?$select=id,displayName,roleTemplateId', { quiet: true }).catch(() => [] as any[]),
  ]);
  const tenant = org?.value?.[0];
  const has = (...ids: string[]) => roles.some((r) => ids.includes(r.roleTemplateId));
  const ga = has(ROLE.globalAdmin);
  // A scope entry may list alternatives: ['Policy.Read.ConditionalAccess', 'Policy.Read.All'] means either one.
  const check = (id: string, label: string, scopes: Array<string | string[]>, roleOk: boolean, need: string, maybeNote: string): FeatureCheck => {
    const missing = scopes.filter((s) => !hasScope(...(Array.isArray(s) ? s : [s]))).map((s) => (Array.isArray(s) ? s.join(' or ') : s));
    if (missing.length) return { id, label, status: 'no', need, detail: `The token is missing ${missing.join(', ')}. Add the delegated permission to the setup app, grant consent, and sign in again.` };
    if (ga || roleOk) return { id, label, status: 'ok', need, detail: 'Your role and the token allow it.' };
    return { id, label, status: 'maybe', need, detail: maybeNote };
  };
  const features: FeatureCheck[] = [
    check('apps', 'Create and change the TrustBench apps', ['Application.ReadWrite.All'], has(ROLE.appAdmin, ROLE.cloudAppAdmin), 'Application Administrator or Cloud Application Administrator', 'Works only if your tenant lets users register applications; the SAML enterprise app still needs an application admin role.'),
    check('consent', 'Grant admin consent (Microsoft Graph permissions)', ['DelegatedPermissionGrant.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All'], has(ROLE.privRoleAdmin), 'Privileged Role Administrator or Global Administrator', 'Setup still runs; the consent step becomes a warning and you grant consent in the portal.'),
    check('assign', 'Assign users and groups to app roles', ['AppRoleAssignment.ReadWrite.All'], has(ROLE.appAdmin, ROLE.cloudAppAdmin, ROLE.userAdmin), 'Application Administrator, Cloud Application Administrator or app owner', 'Works for apps you own (whoever creates an app registration becomes its owner).'),
    check('users', 'Create test users and run joiner / mover / leaver', ['User.ReadWrite.All'], has(ROLE.userAdmin), 'User Administrator', 'Creating users needs User Administrator; leave "Create test users" unticked.'),
    check('groups', 'Create lab groups and change membership', ['Group.ReadWrite.All'], has(ROLE.groupsAdmin, ROLE.userAdmin), 'Groups Administrator or User Administrator', 'You can change groups you own only.'),
    check('scim', 'Configure SCIM provisioning', ['Synchronization.ReadWrite.All'], has(ROLE.appAdmin, ROLE.cloudAppAdmin, ROLE.hybridAdmin), 'Application Administrator or Cloud Application Administrator', 'Provisioning setup may be refused.'),
    check('signins', 'Read sign-in logs (sign-in debugger)', ['AuditLog.Read.All'], has(ROLE.reportsReader, ROLE.securityReader, ROLE.securityAdmin, ROLE.globalReader), 'Reports Reader, Security Reader or Global Reader, plus an Entra ID P1 licence', 'Sign-in logs need a reader role and Entra ID P1.'),
    check('ca-read', 'See which Conditional Access policy applied (read-only)', ['AuditLog.Read.All', ['Policy.Read.ConditionalAccess', 'Policy.Read.All', 'Policy.ReadWrite.ConditionalAccess']], has(ROLE.globalReader, ROLE.securityReader, ROLE.securityAdmin, ROLE.caAdmin), 'Global Reader, Security Reader, Security Administrator or Conditional Access Administrator', 'Without one of these roles Graph leaves out the per-policy list; you still see the overall Conditional Access status.'),
  ];
  return {
    tenant: { id: tenant?.id ?? admin.tenantId, name: tenant?.displayName ?? '', defaultDomain: tenant?.verifiedDomains?.find((d: any) => d.isDefault)?.name ?? '' },
    me: { id: me.id, displayName: me.displayName, upn: me.userPrincipalName },
    roles: roles.map((r) => r.displayName as string).sort(),
    scopes: admin.scopes,
    source: admin.source,
    features,
  };
}

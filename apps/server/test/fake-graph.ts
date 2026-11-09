// In-memory fake of the Microsoft Graph endpoints TrustBench uses, plugged in through setGraphTransport().
// It keeps the rules that matter for the lab: one service principal per appId, app role IDs must exist,
// no duplicate assignments, a recycle bin for apps and users (groups are hard-deleted), and a Bearer token.
// It also seeds objects TrustBench did NOT create, so tests can prove the guard leaves them alone.
import { randomBytes, randomUUID } from 'node:crypto';

type Obj = Record<string, any>;

export const FAKE = {
  tenantId: 'tenant-0001',
  domain: 'lab.test',
  token: 'fake-graph-token',
  me: { id: 'me-0001', displayName: 'Lab Admin', userPrincipalName: 'admin@lab.test' },
  graphAppId: '00000003-0000-0000-c000-000000000000',
};

const ZERO = '00000000-0000-0000-0000-000000000000';

/**
 * `p1: false` emulates a tenant without Entra ID P1: assigning a group to an app role is refused.
 * (The wording of Entra's real error is not reproduced; TrustBench does not depend on it.)
 */
export function createFakeGraph(opts: { metadataCertBase64?: () => string; p1?: boolean; signIns?: any[] } = {}) {
  const apps = new Map<string, Obj>();
  const sps = new Map<string, Obj>();
  const users = new Map<string, Obj>();
  const groups = new Map<string, Obj>();
  const grants = new Map<string, Obj>();
  const assignments = new Map<string, Obj>();
  const deleted = new Map<string, Obj>();
  const calls: Array<{ method: string; path: string; query: string; body?: any }> = [];
  /** Every secretText handed out, so tests can check none of them reached the trace. */
  const issuedSecrets: string[] = [];
  let throttle = 0;

  const scope = (value: string) => ({ id: randomUUID(), value, type: 'User', isEnabled: true });
  sps.set('sp-graph', { id: 'sp-graph', appId: FAKE.graphAppId, displayName: 'Microsoft Graph', tags: [], appRoles: [], oauth2PermissionScopes: ['User.Read', 'openid', 'profile', 'email', 'offline_access'].map(scope) });
  users.set(FAKE.me.id, { ...FAKE.me, companyName: null, accountEnabled: true });

  // Objects that belong to the tenant, not to TrustBench.
  const foreignApp = { id: 'app-payroll', appId: 'appid-payroll', displayName: 'Payroll (production)', tags: [], passwordCredentials: [], keyCredentials: [], createdDateTime: new Date().toISOString() };
  apps.set(foreignApp.id, foreignApp);
  sps.set('sp-payroll', { id: 'sp-payroll', appId: foreignApp.appId, displayName: foreignApp.displayName, tags: [] });
  users.set('user-ceo', { id: 'user-ceo', userPrincipalName: 'ceo@lab.test', displayName: 'CEO', companyName: 'Contoso', accountEnabled: true });
  // tb- prefix but no marker: must still be refused.
  users.set('user-impostor', { id: 'user-impostor', userPrincipalName: 'tb-impostor@lab.test', displayName: 'Not a lab user', companyName: 'Contoso', accountEnabled: true });
  groups.set('group-finance', { id: 'group-finance', displayName: 'Finance', mailNickname: 'tb-finance', description: 'Real finance team', securityEnabled: true });

  const appByAppId = (appId: string) => [...apps.values()].find((a) => a.appId === appId);
  const spByAppId = (appId: string) => [...sps.values()].find((s) => s.appId === appId);
  /** A service principal shows the roles and scopes of its application, like in Entra. */
  const spView = (sp: Obj) => {
    const app = appByAppId(sp.appId);
    return app ? { ...sp, appRoles: app.appRoles ?? [], oauth2PermissionScopes: app.api?.oauth2PermissionScopes ?? [] } : sp;
  };
  const principal = (id: string) => {
    if (users.has(id)) return { type: 'User', name: users.get(id)!.displayName };
    if (groups.has(id)) return { type: 'Group', name: groups.get(id)!.displayName };
    if (sps.has(id)) return { type: 'ServicePrincipal', name: sps.get(id)!.displayName };
    return null;
  };
  const quoted = (filter: string, field: string) => filter.match(new RegExp(`${field} eq '([^']+)'`))?.[1];
  /** identifierUris are unique across the tenant, including apps in the recycle bin (that is why a permanent delete matters). */
  const identifierClash = (uris: string[] | undefined, selfId: string) => {
    const others = [...apps.values(), ...[...deleted.values()].filter((d) => d.kind === 'application')].filter((a) => a.id !== selfId);
    return (uris ?? []).find((u) => others.some((a) => a.identifierUris?.includes(u)));
  };
  const clashError = (uri: string) => err(400, 'Request_BadRequest', `Another object with the same value for property identifierUris already exists (${uri}).`);

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': randomUUID() } });
  const ok = (body: unknown) => json(200, body);
  const created = (body: unknown) => json(201, body);
  const noContent = () => new Response(null, { status: 204 });
  const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });
  const notFound = (what: string) => err(404, 'Request_ResourceNotFound', `Resource '${what}' does not exist or one of its queried reference-property objects are not present.`);
  const list = (value: unknown[]) => ok({ value });

  function deleteApp(id: string) {
    const app = apps.get(id)!;
    apps.delete(id);
    deleted.set(id, { ...app, kind: 'application' });
    for (const sp of [...sps.values()].filter((s) => s.appId === app.appId)) {
      sps.delete(sp.id);
      for (const [aid, a] of assignments) if (a.resourceId === sp.id || a.principalId === sp.id) assignments.delete(aid);
      for (const [gid, g] of grants) if (g.clientId === sp.id || g.resourceId === sp.id) grants.delete(gid);
    }
  }

  function federationMetadata(url: URL) {
    const cert = opts.metadataCertBase64?.() ?? '';
    const tenant = url.pathname.split('/')[1];
    const sso = `https://login.microsoftonline.com/${tenant}/saml2`;
    return `<?xml version="1.0" encoding="utf-8"?>
<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://sts.windows.net/${tenant}/">
  <IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <KeyDescriptor use="signing"><KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${cert}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>
    <SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${sso}"/>
    <SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${sso}"/>
  </IDPSSODescriptor>
</EntityDescriptor>`;
  }

  async function handle(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.host === 'login.microsoftonline.com' && /federationmetadata/i.test(url.pathname)) {
      return new Response(federationMetadata(url), { status: 200, headers: { 'content-type': 'application/samlmetadata+xml' } });
    }
    if (url.host !== 'graph.microsoft.com') return err(502, 'UnexpectedHost', `The fake Graph does not serve ${url.host}`);
    if (new Headers(init.headers).get('authorization') !== `Bearer ${FAKE.token}`) return err(401, 'InvalidAuthenticationToken', 'Access token is empty or invalid.');
    if (throttle > 0) {
      throttle--;
      return new Response(JSON.stringify({ error: { code: 'TooManyRequests', message: 'Throttled' } }), { status: 429, headers: { 'retry-after': '1', 'content-type': 'application/json' } });
    }
    const path = decodeURIComponent(url.pathname.replace(/^\/(v1\.0|beta)/, ''));
    const filter = url.searchParams.get('$filter') ?? '';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, query: url.search, body });
    const seg = path.split('/').filter(Boolean);
    const route = `${method} /${seg.map((s, i) => (i % 2 === 1 && !['addPassword', 'removePassword', 'instantiate', 'addTokenSigningCertificate', 'appRoleAssignedTo', 'appRoleAssignments', 'memberOf', 'members', 'deletedItems', 'revokeSignInSessions'].includes(s) ? ':id' : s)).join('/')}`;

    // ---- me / organization
    if (method === 'GET' && path === '/me') return ok(FAKE.me);
    if (method === 'GET' && path === '/me/memberOf/microsoft.graph.directoryRole') return list([{ id: 'role-ga', displayName: 'Global Administrator', roleTemplateId: '62e90394-69f5-4237-9190-012177145e10' }]);
    if (method === 'GET' && path === '/organization') return list([{ id: FAKE.tenantId, displayName: 'Lab tenant', verifiedDomains: [{ name: 'lab.onmicrosoft.com', isDefault: false }, { name: FAKE.domain, isDefault: true }] }]);

    // ---- applications
    if (method === 'GET' && path === '/applications') {
      const tag = filter.match(/tags\/any\(t:t eq '([^']+)'\)/)?.[1];
      return list([...apps.values()].filter((a) => !tag || a.tags?.includes(tag)));
    }
    if (method === 'POST' && path === '/applications') {
      const clash = identifierClash(body.identifierUris, '');
      if (clash) return clashError(clash);
      const app = { passwordCredentials: [], keyCredentials: [], ...body, id: randomUUID(), appId: randomUUID(), createdDateTime: new Date().toISOString() };
      apps.set(app.id, app);
      return created(app);
    }
    if (seg[0] === 'applications' && seg[1]) {
      const app = apps.get(seg[1]);
      if (!app) return notFound(seg[1]);
      if (seg.length === 2) {
        if (method === 'GET') return ok(app);
        if (method === 'PATCH') {
          const clash = identifierClash(body.identifierUris, app.id);
          if (clash) return clashError(clash);
          Object.assign(app, body);
          return noContent();
        }
        if (method === 'DELETE') {
          deleteApp(app.id);
          return noContent();
        }
      }
      if (method === 'POST' && seg[2] === 'addPassword') {
        const secretText = `FakeSecret~${randomBytes(18).toString('base64url')}`;
        issuedSecrets.push(secretText);
        const cred = { keyId: randomUUID(), displayName: body?.passwordCredential?.displayName, endDateTime: body?.passwordCredential?.endDateTime, hint: secretText.slice(0, 3) };
        app.passwordCredentials = [...(app.passwordCredentials ?? []), cred];
        return ok({ ...cred, secretText });
      }
      if (method === 'POST' && seg[2] === 'removePassword') {
        const before = app.passwordCredentials?.length ?? 0;
        app.passwordCredentials = (app.passwordCredentials ?? []).filter((p: Obj) => p.keyId !== body?.keyId);
        return app.passwordCredentials.length === before ? err(400, 'Request_BadRequest', `No password credential with keyId ${body?.keyId}`) : noContent();
      }
    }
    if (method === 'POST' && seg[0] === 'applicationTemplates' && seg[2] === 'instantiate') {
      // The non-gallery template creates an untagged app and service principal (setup tags them afterwards).
      const app = { id: randomUUID(), appId: randomUUID(), displayName: body.displayName, tags: [], passwordCredentials: [], keyCredentials: [], createdDateTime: new Date().toISOString() };
      apps.set(app.id, app);
      const sp = { id: randomUUID(), appId: app.appId, displayName: body.displayName, tags: ['WindowsAzureActiveDirectoryIntegratedApp'], keyCredentials: [], accountEnabled: true };
      sps.set(sp.id, sp);
      return created({ application: app, servicePrincipal: sp });
    }

    // ---- service principals
    const byAppId = path.match(/^\/servicePrincipals\(appId='([^']+)'\)$/);
    if (method === 'GET' && byAppId) {
      const sp = spByAppId(byAppId[1]!);
      return sp ? ok(spView(sp)) : notFound(byAppId[1]!);
    }
    if (method === 'GET' && path === '/servicePrincipals') {
      const appId = quoted(filter, 'appId');
      return list([...sps.values()].filter((s) => !appId || s.appId === appId).map(spView));
    }
    if (method === 'POST' && path === '/servicePrincipals') {
      if (!appByAppId(body.appId)) return err(400, 'Request_BadRequest', `The appId '${body.appId}' of the service principal does not reference a valid application object.`);
      if (spByAppId(body.appId)) return err(409, 'Request_MultipleObjectsWithSameKeyValue', 'The service principal already exists.');
      const sp = { accountEnabled: true, appRoleAssignmentRequired: false, keyCredentials: [], ...body, id: randomUUID(), displayName: appByAppId(body.appId)!.displayName };
      sps.set(sp.id, sp);
      return created(spView(sp));
    }
    if (seg[0] === 'servicePrincipals' && seg[1]) {
      const sp = sps.get(seg[1]);
      if (!sp) return notFound(seg[1]);
      if (seg.length === 2) {
        if (method === 'GET') return ok(spView(sp));
        if (method === 'PATCH') {
          Object.assign(sp, body);
          return noContent();
        }
      }
      if (method === 'POST' && seg[2] === 'addTokenSigningCertificate') {
        const thumbprint = randomBytes(20).toString('hex').toUpperCase();
        const keyId = randomUUID();
        sp.keyCredentials = [...(sp.keyCredentials ?? []), { keyId, usage: 'Verify', type: 'AsymmetricX509Cert', customKeyIdentifier: thumbprint }, { keyId: randomUUID(), usage: 'Sign', type: 'X509CertAndPassword', customKeyIdentifier: thumbprint }];
        return ok({ thumbprint, keyId, displayName: body.displayName, endDateTime: body.endDateTime });
      }
      if (seg[2] === 'appRoleAssignedTo') {
        if (method === 'GET') return list([...assignments.values()].filter((a) => a.resourceId === sp.id));
        if (method === 'POST') {
          const who = principal(body.principalId);
          if (!who) return notFound(body.principalId);
          if (who.type === 'Group' && opts.p1 === false) return err(400, 'Request_BadRequest', 'Group-based assignment to applications needs Microsoft Entra ID P1 or P2.');
          if (body.resourceId !== sp.id) return err(400, 'Request_BadRequest', 'resourceId must match the service principal in the URL');
          if (body.appRoleId !== ZERO && !spView(sp).appRoles?.some((r: Obj) => r.id === body.appRoleId)) return err(400, 'Request_BadRequest', `Permission ${body.appRoleId} does not exist on the resource`);
          if ([...assignments.values()].some((a) => a.resourceId === sp.id && a.principalId === body.principalId && a.appRoleId === body.appRoleId)) return err(400, 'Request_BadRequest', 'Permission being assigned already exists on the object');
          const a = { id: randomUUID(), principalId: body.principalId, principalType: who.type, principalDisplayName: who.name, resourceId: sp.id, resourceDisplayName: sp.displayName, appRoleId: body.appRoleId, createdDateTime: new Date().toISOString() };
          assignments.set(a.id, a);
          return created(a);
        }
        if (method === 'DELETE' && seg[3]) {
          if (!assignments.has(seg[3])) return notFound(seg[3]);
          assignments.delete(seg[3]);
          return noContent();
        }
      }
      if (method === 'GET' && seg[2] === 'appRoleAssignments') return list([...assignments.values()].filter((a) => a.principalId === sp.id));
    }

    // ---- delegated permission grants
    if (method === 'GET' && path === '/oauth2PermissionGrants') {
      const clientId = quoted(filter, 'clientId');
      const resourceId = quoted(filter, 'resourceId');
      return list([...grants.values()].filter((g) => (!clientId || g.clientId === clientId) && (!resourceId || g.resourceId === resourceId)));
    }
    if (method === 'POST' && path === '/oauth2PermissionGrants') {
      const g = { ...body, id: randomUUID() };
      grants.set(g.id, g);
      return created(g);
    }
    if (method === 'PATCH' && seg[0] === 'oauth2PermissionGrants' && seg[1]) {
      const g = grants.get(seg[1]);
      if (!g) return notFound(seg[1]);
      Object.assign(g, body);
      return noContent();
    }

    // ---- users
    if (method === 'GET' && path === '/users') {
      const prefix = filter.match(/startswith\(userPrincipalName,'([^']+)'\)/)?.[1];
      return list([...users.values()].filter((u) => !prefix || u.userPrincipalName.toLowerCase().startsWith(prefix.toLowerCase())));
    }
    if (method === 'POST' && path === '/users') {
      if ([...users.values()].some((u) => u.userPrincipalName === body.userPrincipalName)) return err(400, 'Request_BadRequest', 'Another object with the same value for property userPrincipalName already exists.');
      const { passwordProfile: _p, ...rest } = body;
      const u = { ...rest, id: randomUUID() };
      users.set(u.id, u);
      return created(u);
    }
    if (seg[0] === 'users' && seg[1]) {
      const u = users.get(seg[1]) ?? [...users.values()].find((x) => x.userPrincipalName === seg[1]);
      if (!u) return notFound(seg[1]);
      if (seg.length === 2) {
        if (method === 'GET') return ok(u);
        if (method === 'PATCH') {
          const { passwordProfile: _p, ...rest } = body;
          Object.assign(u, rest);
          return noContent();
        }
        if (method === 'DELETE') {
          users.delete(u.id);
          deleted.set(u.id, { ...u, kind: 'user' });
          for (const [aid, a] of assignments) if (a.principalId === u.id) assignments.delete(aid);
          for (const g of groups.values()) g.members = (g.members ?? []).filter((m: string) => m !== u.id);
          return noContent();
        }
      }
      if (method === 'GET' && seg[2] === 'appRoleAssignments') return list([...assignments.values()].filter((a) => a.principalId === u.id));
      if (method === 'DELETE' && seg[2] === 'appRoleAssignments' && seg[3]) {
        const a = assignments.get(seg[3]);
        if (!a || a.principalId !== u.id) return notFound(seg[3]);
        assignments.delete(seg[3]);
        return noContent();
      }
      if (method === 'POST' && seg[2] === 'revokeSignInSessions') {
        u.signInSessionsValidFromDateTime = new Date().toISOString();
        return ok({ value: true });
      }
      if (method === 'GET' && seg[2] === 'memberOf') return list([...groups.values()].filter((g) => (g.members ?? []).includes(u.id)).map(({ members: _m, ...g }) => g));
    }

    // ---- groups
    if (method === 'GET' && path === '/groups') {
      const prefix = filter.match(/startswith\(mailNickname,'([^']+)'\)/)?.[1];
      const nick = quoted(filter, 'mailNickname');
      return list([...groups.values()].filter((g) => (!prefix || g.mailNickname.startsWith(prefix)) && (!nick || g.mailNickname === nick)).map(({ members: _m, ...g }) => g));
    }
    if (method === 'POST' && path === '/groups') {
      const g = { ...body, id: randomUUID(), members: [] };
      groups.set(g.id, g);
      return created(g);
    }
    if (seg[0] === 'groups' && seg[1]) {
      const g = groups.get(seg[1]);
      if (!g) return notFound(seg[1]);
      if (seg.length === 2 && method === 'GET') {
        const { members: _m, ...rest } = g;
        return ok(rest);
      }
      if (seg.length === 2 && method === 'DELETE') {
        groups.delete(g.id); // security groups skip the recycle bin
        for (const [aid, a] of assignments) if (a.principalId === g.id) assignments.delete(aid);
        return noContent();
      }
      if (method === 'GET' && seg[2] === 'appRoleAssignments') return list([...assignments.values()].filter((a) => a.principalId === g.id));
      if (seg[2] === 'members' && seg[3] === '$ref' && method === 'POST') {
        const id = String(body['@odata.id']).split('/').pop()!;
        if ((g.members ?? []).includes(id)) return err(400, 'Request_BadRequest', 'One or more added object references already exist for the following modified properties: members.');
        g.members = [...(g.members ?? []), id];
        return noContent();
      }
      if (seg[2] === 'members' && seg[4] === '$ref' && method === 'DELETE') {
        g.members = (g.members ?? []).filter((m: string) => m !== seg[3]);
        return noContent();
      }
    }

    // ---- recycle bin, sign-in logs
    if (method === 'GET' && path === '/directory/deletedItems/microsoft.graph.application') return list([...deleted.values()].filter((d) => d.kind === 'application').map(({ kind: _k, ...a }) => a));
    if (method === 'DELETE' && seg[0] === 'directory' && seg[1] === 'deletedItems' && seg[2]) {
      if (!deleted.has(seg[2])) return notFound(seg[2]);
      deleted.delete(seg[2]);
      return noContent();
    }
    if (method === 'GET' && path === '/auditLogs/signIns') return list(opts.signIns ?? []);

    return err(400, 'FakeGraph_NotImplemented', `The fake Graph has no route for ${route}`);
  }

  return {
    fetch: handle as typeof fetch,
    apps,
    sps,
    users,
    groups,
    grants,
    assignments,
    deleted,
    calls,
    issuedSecrets,
    /** Next n Graph calls answer 429 with Retry-After: 1. */
    throttleNext(n: number) {
      throttle = n;
    },
    groupByNick: (nick: string) => [...groups.values()].find((g) => g.mailNickname === nick),
    memberIds: (groupId: string) => [...(groups.get(groupId)?.members ?? [])] as string[],
    labApps: () => [...apps.values()].filter((a) => a.tags?.includes('trustbench')),
    appNamed: (name: string) => [...apps.values()].find((a) => a.displayName === name),
    spOf: (appId: string) => spByAppId(appId),
    assignmentsOn: (spId: string) => [...assignments.values()].filter((a) => a.resourceId === spId),
    roleValue: (spId: string, appRoleId: string) => (appRoleId === ZERO ? 'Default access' : spView(sps.get(spId)!).appRoles?.find((r: Obj) => r.id === appRoleId)?.value),
  };
}

export type FakeGraph = ReturnType<typeof createFakeGraph>;

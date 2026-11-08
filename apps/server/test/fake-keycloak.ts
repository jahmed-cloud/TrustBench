// In-memory Keycloak admin REST API (realm "trustbench") and MIT KDC agent, for the role model and JML tests.
// Only the endpoints TrustBench calls are implemented, with Keycloak's status codes, Location headers and
// error bodies. Faults: dropped sockets, Keycloak down, KDC down.
import { randomUUID } from 'node:crypto';

type KcUser = { id: string; username: string; enabled: boolean; firstName?: string; lastName?: string; email?: string; credentials?: unknown; groups: Set<string>; roles: Set<string> };
type KcGroup = { id: string; name: string; path: string; roles: Set<string> };
type KcRole = { id: string; name: string; description: string };

const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } });

/** What undici throws when a pooled socket was closed by the other side. */
export const droppedSocketError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
const refusedError = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 172.18.0.5:8080'), { code: 'ECONNREFUSED' }) });

export function createFakeKeycloak(opts: { adminUser?: string; adminPassword?: string } = {}) {
  const admin = { user: opts.adminUser ?? 'admin', password: opts.adminPassword ?? 'admin' };
  const users = new Map<string, KcUser>();
  const groups = new Map<string, KcGroup>();
  const roles = new Map<string, KcRole>();
  const sessions = new Map<string, Array<{ id: string; start: number }>>();
  const tokens = new Set<string>();
  const calls: Array<{ method: string; path: string }> = [];
  const state = { drop: 0, dropped: 0, down: false, tokenRequests: 0 };

  // Built-in roles every realm has (TrustBench must filter them out of the roles it reports).
  for (const name of ['default-roles-trustbench', 'offline_access', 'uma_authorization']) roles.set(name, { id: randomUUID(), name, description: '' });

  const rep = {
    user: (u: KcUser) => ({ id: u.id, username: u.username, enabled: u.enabled, firstName: u.firstName, lastName: u.lastName, email: u.email }),
    group: (g: KcGroup) => ({ id: g.id, name: g.name, path: g.path }),
    role: (r: KcRole) => ({ id: r.id, name: r.name, description: r.description, composite: false, clientRole: false }),
  };
  const roleNamed = (name: string) => roles.get(name);

  async function handle(method: string, url: URL, init?: RequestInit): Promise<Response> {
    const path = url.pathname;
    calls.push({ method, path: `${path}${url.search}` });

    if (path === '/realms/master/protocol/openid-connect/token' && method === 'POST') {
      state.tokenRequests++;
      const f = new URLSearchParams(String(init?.body ?? ''));
      if (f.get('grant_type') !== 'password' || f.get('client_id') !== 'admin-cli') return json(400, { error: 'invalid_request' });
      if (f.get('username') !== admin.user || f.get('password') !== admin.password) return json(401, { error: 'invalid_grant', error_description: 'Invalid user credentials' });
      const t = `kc-admin-${randomUUID()}`;
      tokens.add(t);
      return json(200, { access_token: t, expires_in: 60, token_type: 'Bearer' });
    }

    const base = '/admin/realms/trustbench';
    if (!path.startsWith(base)) return json(404, { error: 'Realm not found.' });
    const auth = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '');
    if (!auth || !tokens.has(auth)) return json(401, { error: 'HTTP 401 Unauthorized' });
    const rest = path.slice(base.length);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const q = url.searchParams;
    const loc = (kind: string, id: string) => ({ location: `${url.origin}${base}/${kind}/${id}` });
    let m: RegExpMatchArray | null;

    // ---- users
    if (rest === '/users' && method === 'GET') {
      const name = (q.get('username') ?? '').toLowerCase();
      const list = [...users.values()].filter((u) => (q.get('exact') === 'true' ? u.username === name : u.username.includes(name)));
      return json(200, list.map(rep.user));
    }
    if (rest === '/users' && method === 'POST') {
      const username = String(body.username).toLowerCase();
      if ([...users.values()].some((u) => u.username === username)) return json(409, { errorMessage: 'User exists with same username' });
      const u: KcUser = { id: randomUUID(), username, enabled: body.enabled !== false, firstName: body.firstName, lastName: body.lastName, email: body.email, credentials: body.credentials, groups: new Set(), roles: new Set(['default-roles-trustbench']) };
      users.set(u.id, u);
      return json(201, undefined, loc('users', u.id));
    }
    if ((m = rest.match(/^\/users\/([^/]+)(\/.*)?$/))) {
      const u = users.get(m[1]!);
      if (!u) return json(404, { error: 'User not found' });
      const sub = m[2] ?? '';
      if (sub === '' && method === 'GET') return json(200, rep.user(u));
      if (sub === '' && method === 'PUT') {
        if (body.enabled !== undefined) u.enabled = !!body.enabled;
        return json(204);
      }
      if (sub === '' && method === 'DELETE') {
        users.delete(u.id);
        sessions.delete(u.id);
        return json(204);
      }
      if (sub === '/logout' && method === 'POST') {
        sessions.delete(u.id);
        return json(204);
      }
      if (sub === '/sessions' && method === 'GET') return json(200, sessions.get(u.id) ?? []);
      if (sub === '/groups' && method === 'GET') return json(200, [...u.groups].map((id) => rep.group(groups.get(id)!)));
      if ((m = sub.match(/^\/groups\/([^/]+)$/))) {
        const g = groups.get(m[1]!);
        if (!g) return json(404, { error: 'Group not found' });
        if (method === 'PUT') u.groups.add(g.id);
        else if (method === 'DELETE') u.groups.delete(g.id);
        else return json(405);
        return json(204);
      }
      if (sub === '/role-mappings/realm/composite' && method === 'GET') {
        const names = new Set([...u.roles, ...[...u.groups].flatMap((id) => [...(groups.get(id)?.roles ?? [])])]);
        if (names.has('default-roles-trustbench')) (names.add('offline_access'), names.add('uma_authorization'));
        return json(200, [...names].map((n) => rep.role(roleNamed(n)!)));
      }
    }

    // ---- groups
    if (rest === '/groups' && method === 'GET') {
      const s = q.get('search') ?? '';
      return json(200, [...groups.values()].filter((g) => (q.get('exact') === 'true' ? g.name === s : g.name.includes(s))).map(rep.group));
    }
    if (rest === '/groups' && method === 'POST') {
      if ([...groups.values()].some((g) => g.name === body.name)) return json(409, { errorMessage: `Top level group named '${body.name}' already exists.` });
      const g: KcGroup = { id: randomUUID(), name: body.name, path: `/${body.name}`, roles: new Set() };
      groups.set(g.id, g);
      return json(201, undefined, loc('groups', g.id));
    }
    if ((m = rest.match(/^\/groups\/([^/]+)\/role-mappings\/realm$/))) {
      const g = groups.get(m[1]!);
      if (!g) return json(404, { error: 'Could not find group by id' });
      if (method === 'GET') return json(200, [...g.roles].map((n) => rep.role(roleNamed(n)!)));
      for (const r of body as Array<{ id: string; name: string }>) {
        const known = roleNamed(r.name);
        if (!known || known.id !== r.id) return json(404, { error: 'Could not find role' });
        if (method === 'POST') g.roles.add(r.name);
        else if (method === 'DELETE') g.roles.delete(r.name);
      }
      return json(204);
    }

    // ---- realm roles
    if ((m = rest.match(/^\/roles\/([^/]+)$/)) && method === 'GET') {
      const r = roleNamed(decodeURIComponent(m[1]!));
      return r ? json(200, rep.role(r)) : json(404, { error: 'Could not find role' });
    }
    if (rest === '/roles' && method === 'POST') {
      if (roles.has(body.name)) return json(409, { errorMessage: `Role with name ${body.name} already exists` });
      roles.set(body.name, { id: randomUUID(), name: body.name, description: body.description ?? '' });
      return json(201, undefined, loc('roles', encodeURIComponent(body.name)));
    }

    return json(404, { error: `fake Keycloak: ${method} ${rest} not implemented` });
  }

  return {
    users,
    groups,
    roles,
    sessions,
    calls,
    state,
    /** Makes the next n requests fail as a dropped keep-alive socket. */
    dropNext(n = 1) {
      state.drop = n;
    },
    setDown(down: boolean) {
      state.down = down;
    },
    /** Invalidates every admin token handed out so far. */
    revokeTokens() {
      tokens.clear();
    },
    userNamed: (username: string) => [...users.values()].find((u) => u.username === username.toLowerCase()),
    groupNamed: (name: string) => [...groups.values()].find((g) => g.name === name),
    groupNames: (u: KcUser) => [...u.groups].map((id) => groups.get(id)!.name).sort(),
    /** An SSO session, as if the user had signed in through the Keycloak login page. */
    signIn(username: string) {
      const u = [...users.values()].find((x) => x.username === username.toLowerCase());
      if (!u?.enabled) throw new Error(`fake Keycloak: ${username} cannot sign in`);
      sessions.set(u.id, [...(sessions.get(u.id) ?? []), { id: randomUUID(), start: Date.now() }]);
    },
    /** Adds a user directly, as if someone had created it in the admin console. */
    addUser(username: string) {
      const u: KcUser = { id: randomUUID(), username: username.toLowerCase(), enabled: true, groups: new Set(), roles: new Set(['default-roles-trustbench']) };
      users.set(u.id, u);
      return u;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (state.down) throw refusedError();
      if (state.drop > 0) {
        state.drop--;
        state.dropped++;
        throw droppedSocketError();
      }
      return handle((init?.method ?? 'GET').toUpperCase(), new URL(String(input)), init);
    }) as typeof fetch,
  };
}
export type FakeKeycloak = ReturnType<typeof createFakeKeycloak>;

// ---------------------------------------------------------------- MIT KDC agent

const PASSWORD_RE = /^[A-Za-z0-9!#%^*()_+=\-.,:~]{8,64}$/;

/** The KDC agent's /principals endpoints (infra/kerberos/kdc/agent.ts), same response shapes. */
export function createFakeKdc(opts: { realm?: string; token?: string } = {}) {
  const realm = opts.realm ?? 'LAB.LOCAL';
  const principals = new Map<string, { password?: string; locked: boolean }>();
  const state = { down: false };
  const full = (name: unknown) => `${String(name ?? '').replace(new RegExp(`@${realm.replace(/\./g, '\\.')}$`), '')}@${realm}`;

  async function handle(method: string, url: URL, init?: RequestInit): Promise<Response> {
    if (opts.token && new Headers(init?.headers).get('x-internal-token') !== opts.token) return json(401, { error: 'unauthorized' });
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (method === 'GET' && url.pathname === '/principals') {
      return json(200, { principals: [...principals].map(([name, p]) => ({ name, kvno: 1, attributes: p.locked ? 'DISALLOW_ALL_TIX' : '', builtin: false })) });
    }
    if (method === 'POST' && url.pathname === '/principals') {
      if (body.password !== undefined && !PASSWORD_RE.test(String(body.password))) return json(500, { error: 'Password must be 8-64 characters of letters, digits or !#%^*()_+=-.,:~' });
      principals.set(full(body.name), { password: body.password, locked: false });
      return json(200, { command: 'kadmin.local -q "addprinc -pw ****"', output: '' });
    }
    if (method === 'DELETE' && url.pathname === '/principals') {
      principals.delete(full(body.name));
      return json(200, { command: 'kadmin.local -q "delprinc -force"', output: '' });
    }
    if (method === 'POST' && url.pathname === '/principals/lock') {
      const p = principals.get(full(body.name));
      if (!p) return json(500, { error: `Principal does not exist while modifying "${full(body.name)}"` });
      p.locked = body.locked !== false;
      return json(200, { command: `kadmin.local -q "modprinc ${p.locked ? '-' : '+'}allow_tix"`, output: '' });
    }
    return json(404, { error: 'not found' });
  }

  return {
    principals,
    state,
    get: (name: string) => principals.get(full(name)),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (state.down) throw refusedError();
      return handle((init?.method ?? 'GET').toUpperCase(), new URL(String(input)), init);
    }) as typeof fetch,
  };
}
export type FakeKdc = ReturnType<typeof createFakeKdc>;

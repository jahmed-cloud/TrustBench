// Connections = named IdP configurations per protocol (e.g. "entra" OIDC, "entra-saml" SAML, "keycloak" OIDC).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cfg } from './config.ts';
import { getDb, nowIso } from './db.ts';
import { getProvider } from './providers/index.ts';
import type { OidcConnConfig, SamlConnConfig } from './providers/types.ts';
import { trace } from './trace.ts';

export type Protocol = 'oidc' | 'saml';
export type Connection<T = OidcConnConfig | SamlConnConfig> = {
  slug: string;
  provider: string;
  protocol: Protocol;
  name: string;
  config: T;
  createdAt: string;
  updatedAt: string;
};

export const SECRET_FIELDS = ['clientSecret', 'apiClientSecret'];
export const MASK = '••••••••';
export const KEYCLOAK_DEV_SECRET = 'trustbench-keycloak-dev-secret';

type Listener = (slug: string) => void;
const changeListeners = new Set<Listener>();
export function onConnectionChange(l: Listener) {
  changeListeners.add(l);
}
function emitChange(slug: string) {
  for (const l of changeListeners) l(slug);
}

function fromRow(r: any): Connection {
  return { slug: r.slug, provider: r.provider, protocol: r.protocol, name: r.name, config: JSON.parse(r.config), createdAt: r.created_at, updatedAt: r.updated_at };
}

export function listConnections(): Connection[] {
  return (getDb().prepare('SELECT * FROM connections ORDER BY protocol, slug').all() as any[]).map(fromRow);
}

export function getConnection(slug: string): Connection | undefined {
  const r = getDb().prepare('SELECT * FROM connections WHERE slug = ?').get(slug);
  return r ? fromRow(r) : undefined;
}

export function requireConnection<T extends OidcConnConfig | SamlConnConfig>(slug: string, protocol: Protocol): Connection<T> {
  const c = getConnection(slug);
  if (!c || c.protocol !== protocol) throw Object.assign(new Error(`No ${protocol.toUpperCase()} connection named "${slug}"`), { status: 404 });
  return c as Connection<T>;
}

export function withDefaults(provider: string, protocol: Protocol, config: Record<string, unknown>) {
  const p = getProvider(provider);
  return { ...(protocol === 'oidc' ? p.oidc.defaults : p.saml.defaults), ...config } as any;
}

export function saveConnection(input: { slug: string; provider: string; protocol: Protocol; name: string; config: Record<string, unknown> }) {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.slug)) throw Object.assign(new Error('Slug must be 2-41 chars: lowercase letters, digits, dashes'), { status: 400 });
  const existing = getConnection(input.slug);
  const config: Record<string, unknown> = { ...input.config };
  for (const k of SECRET_FIELDS) {
    if (config[k] === MASK) config[k] = (existing?.config as any)?.[k];
  }
  const merged = withDefaults(input.provider, input.protocol, config);
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO connections (slug, provider, protocol, name, config, created_at, updated_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(slug) DO UPDATE SET provider = excluded.provider, protocol = excluded.protocol, name = excluded.name, config = excluded.config, updated_at = excluded.updated_at`,
    )
    .run(input.slug, input.provider, input.protocol, input.name, JSON.stringify(merged), existing?.createdAt ?? now, now);
  emitChange(input.slug);
  return getConnection(input.slug)!;
}

export function updateConfig(slug: string, patch: Record<string, unknown>) {
  const c = getConnection(slug);
  if (!c) throw new Error(`Unknown connection ${slug}`);
  return saveConnection({ ...c, config: { ...(c.config as any), ...patch } });
}

export function deleteConnection(slug: string) {
  getDb().prepare('DELETE FROM connections WHERE slug = ?').run(slug);
  emitChange(slug);
}

export function maskConnection(c: Connection) {
  const config: Record<string, unknown> = { ...(c.config as any) };
  for (const k of SECRET_FIELDS) if (config[k]) config[k] = MASK;
  return { ...c, config };
}

export function endpoints(c: Connection) {
  const base = cfg().publicBaseUrl;
  if (c.protocol === 'oidc') {
    return {
      login: `${base}/oidc/${c.slug}/login`,
      callback: `${base}/oidc/${c.slug}/callback`,
      frontchannel: `${base}/oidc/${c.slug}/frontchannel-logout`,
      loggedOut: `${base}/oidc/${c.slug}/logged-out`,
      certDownload: `${base}/api/connections/${c.slug}/client-cert.pem`,
    };
  }
  const sc = c.config as SamlConnConfig;
  return {
    entityId: sc.spEntityId,
    login: `${base}/saml/${c.slug}/login`,
    acs: `${base}/saml/${c.slug}/acs`,
    slo: `${base}/saml/${c.slug}/slo`,
    metadata: `${base}/saml/${c.slug}/metadata`,
  };
}

export function connectionStatus(c: Connection) {
  const p = getProvider(c.provider);
  const missing = c.protocol === 'oidc' ? p.oidc.missing(c.config as OidcConnConfig) : p.saml.missing(resolveSaml(c as Connection<SamlConnConfig>));
  return { configured: missing.length === 0, missing };
}

export function setupItems(c: Connection) {
  const p = getProvider(c.provider);
  const e = endpoints(c) as any;
  return c.protocol === 'oidc' ? p.oidc.setup(e, c.config as OidcConnConfig) : p.saml.setup(e, c.config as SamlConnConfig);
}

/** SAML config with provider-derived defaults (entry point, issuer, metadata URL) filled in. */
export function resolveSaml(c: Connection<SamlConnConfig>): SamlConnConfig {
  const derived = getProvider(c.provider).saml.derive(c.config);
  const out: SamlConnConfig = { ...c.config };
  for (const [k, v] of Object.entries(derived)) if (v && !(out as any)[k]) (out as any)[k] = v;
  return out;
}

// ---------------------------------------------------------------- seeding

export function seedDefaults() {
  const c = cfg();
  if (!getConnection('entra')) {
    saveConnection({
      slug: 'entra',
      provider: 'entra',
      protocol: 'oidc',
      name: 'Entra ID - OIDC web app',
      config: {
        tenantId: c.entra.tenantId,
        clientId: c.entra.clientId,
        clientSecret: c.entra.clientSecret,
        apiAppId: c.entra.apiAppId,
        apiScope: c.entra.apiAppId ? `api://${c.entra.apiAppId}/Lab.Read` : '',
        apiWriteScope: c.entra.apiAppId ? `api://${c.entra.apiAppId}/Lab.Write` : '',
        apiClientSecret: c.entra.apiClientSecret,
      },
    });
  }
  if (!getConnection('entra-saml')) {
    saveConnection({
      slug: 'entra-saml',
      provider: 'entra',
      protocol: 'saml',
      name: 'Entra ID - SAML enterprise app',
      config: { tenantId: c.entra.tenantId, appId: c.entra.samlAppId, spEntityId: 'urn:trustbench:sp:entra-saml' },
    });
  }
  if (!getConnection('keycloak')) {
    saveConnection({
      slug: 'keycloak',
      provider: 'keycloak',
      protocol: 'oidc',
      name: 'Keycloak (offline) - OIDC',
      config: {
        baseUrl: c.keycloakBrowserUrl,
        backchannelOrigin: c.keycloakBackchannelUrl,
        realm: 'trustbench',
        clientId: 'trustbench-web',
        clientSecret: KEYCLOAK_DEV_SECRET,
        apiAudience: 'trustbench-api',
        apiScope: 'Lab.Read',
        apiWriteScope: 'Lab.Write',
      },
    });
  }
  if (!getConnection('keycloak-saml')) {
    saveConnection({
      slug: 'keycloak-saml',
      provider: 'keycloak',
      protocol: 'saml',
      name: 'Keycloak (offline) - SAML',
      config: { baseUrl: c.keycloakBrowserUrl, backchannelOrigin: c.keycloakBackchannelUrl, realm: 'trustbench', spEntityId: 'urn:trustbench:sp:keycloak-saml' },
    });
  }
  importBootstrap({ onlyIfEmpty: true });
}

export function bootstrapFile() {
  return join(cfg().bootstrapDir, 'entra.json');
}

export function readBootstrap(): Record<string, any> | null {
  const f = bootstrapFile();
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

/** Imports the bootstrap file written by the one-button Entra setup (IDs + secrets of the Entra apps it created). */
export function importBootstrap(opts: { onlyIfEmpty?: boolean } = {}) {
  const b = readBootstrap();
  if (!b?.tenantId) return { imported: false, reason: 'No bootstrap output found (run "Set up everything" on the Entra ID admin page first).' };
  const oidc = getConnection('entra');
  if (opts.onlyIfEmpty && (oidc?.config as OidcConnConfig | undefined)?.clientId) return { imported: false, reason: 'Entra connection already configured' };
  saveConnection({
    slug: 'entra',
    provider: 'entra',
    protocol: 'oidc',
    name: oidc?.name ?? 'Entra ID - OIDC web app',
    config: {
      ...(oidc?.config ?? {}),
      tenantId: b.tenantId,
      clientId: b.web?.appId,
      clientSecret: b.web?.secret,
      apiAppId: b.api?.appId,
      apiScope: b.api?.appId ? `api://${b.api.appId}/Lab.Read` : undefined,
      apiWriteScope: b.api?.appId ? `api://${b.api.appId}/Lab.Write` : undefined,
      apiClientSecret: b.api?.secret,
    },
  });
  if (b.saml?.appId) {
    const saml = getConnection('entra-saml');
    saveConnection({
      slug: 'entra-saml',
      provider: 'entra',
      protocol: 'saml',
      name: saml?.name ?? 'Entra ID - SAML enterprise app',
      config: { ...(saml?.config ?? {}), tenantId: b.tenantId, appId: b.saml.appId, spEntityId: b.saml.entityId ?? 'urn:trustbench:sp:entra-saml' },
    });
  }
  trace({ protocol: 'admin', step: 'bootstrap.import', level: 'success', summary: `Imported Entra bootstrap output for tenant ${b.tenantId}`, payload: { tenantId: b.tenantId, web: b.web?.appId, api: b.api?.appId, saml: b.saml?.appId } });
  return { imported: true, tenantId: b.tenantId };
}

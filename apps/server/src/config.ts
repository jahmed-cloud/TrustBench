import { resolve } from 'node:path';

function env(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function load() {
  const publicBaseUrl = env('PUBLIC_BASE_URL', 'https://localhost:8443').replace(/\/$/, '');
  return {
    port: Number(env('PORT', '3000')),
    publicBaseUrl,
    secureCookies: publicBaseUrl.startsWith('https://'),
    dataDir: resolve(env('DATA_DIR', './data')),
    dbFile: env('DB_FILE', ''),
    labsDir: resolve(env('LABS_DIR', '../../labs')),
    bootstrapDir: resolve(env('BOOTSTRAP_DIR', './bootstrap')),
    publicDir: resolve(env('PUBLIC_DIR', './public')),
    internalToken: env('INTERNAL_TOKEN', 'trustbench-internal-dev-token'),
    sessionSecret: env('SESSION_SECRET', ''),
    labApiUrl: env('LAB_API_URL', 'http://lab-api:4000'),
    krbClientUrl: env('KRB_CLIENT_URL', 'http://krb-client:7000'),
    kdcAgentUrl: env('KDC_AGENT_URL', 'http://kdc:7001'),
    krbAppUrl: env('KRB_APP_URL', 'http://krb-app.lab.local:8088'),
    cloudflaredMetricsUrl: env('CLOUDFLARED_METRICS_URL', 'http://cloudflared:2000'),
    entraCliUrl: env('ENTRA_CLI_URL', 'http://entra-cli:7100'),
    keycloakBrowserUrl: env('KEYCLOAK_BROWSER_URL', 'http://localhost:8180'),
    keycloakBackchannelUrl: env('KEYCLOAK_BACKCHANNEL_URL', 'http://keycloak:8080'),
    keycloakAdminUser: env('KEYCLOAK_ADMIN_USER', 'admin'),
    keycloakAdminPassword: env('KEYCLOAK_ADMIN_PASSWORD', 'admin'),
    entra: {
      tenantId: env('ENTRA_TENANT_ID'),
      clientId: env('ENTRA_CLIENT_ID'),
      clientSecret: env('ENTRA_CLIENT_SECRET'),
      apiAppId: env('ENTRA_API_APP_ID'),
      apiClientSecret: env('ENTRA_API_CLIENT_SECRET'),
      samlAppId: env('ENTRA_SAML_APP_ID'),
    },
    scimToken: env('SCIM_TOKEN'),
    krb: {
      realm: env('KRB_REALM', 'LAB.LOCAL'),
      users: [
        { name: 'alice', password: env('KRB_ALICE_PASSWORD', 'Alice-Lab-Pass1'), defaultRoles: ['Lab.Admin'] },
        { name: 'bob', password: env('KRB_BOB_PASSWORD', 'Bob-Lab-Pass1'), defaultRoles: ['Lab.Viewer'] },
        { name: 'carol', password: env('KRB_CAROL_PASSWORD', 'Carol-Lab-Pass1'), defaultRoles: [] as string[] },
      ],
      servicePrincipal: 'HTTP/krb-app.lab.local',
    },
  };
}

export type Config = ReturnType<typeof load>;
let current: Config | null = null;

export function cfg(): Config {
  if (!current) current = load();
  return current;
}

export function reloadConfig() {
  current = load();
  return current;
}

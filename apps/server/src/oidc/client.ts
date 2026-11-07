import * as client from 'openid-client';
import { importPKCS8 } from 'jose';
import type { Connection } from '../connections.ts';
import { getOrCreateCert, certInfo } from '../certs.ts';
import { getProvider } from '../providers/index.ts';
import type { OidcConnConfig } from '../providers/types.ts';

type Cached = { hash: string; config: Promise<client.Configuration> };
const cache = new Map<string, Cached>();

const BACKCHANNEL_ENDPOINTS = [
  'token_endpoint',
  'jwks_uri',
  'userinfo_endpoint',
  'device_authorization_endpoint',
  'introspection_endpoint',
  'revocation_endpoint',
  'pushed_authorization_request_endpoint',
  'backchannel_authentication_endpoint',
] as const;

export function clientCertId(slug: string) {
  return `oidc-client:${slug}`;
}

export function clientCert(slug: string) {
  const c = getOrCreateCert(clientCertId(slug), 'oidc-client', `trustbench-${slug}-client`);
  return { ...c, info: certInfo(c.certPem) };
}

export async function fetchDiscovery(conn: Connection<OidcConnConfig>) {
  const p = getProvider(conn.provider);
  const url = p.oidc.discoveryUrl(conn.config);
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) }).catch((e) => {
    throw new Error(`Discovery request to ${url} failed: ${e.cause?.code ?? e.message}`);
  });
  if (!res.ok) throw new Error(`Discovery returned HTTP ${res.status} from ${url}${res.status === 400 ? ' (check the tenant ID)' : ''}`);
  const metadata = (await res.json()) as client.ServerMetadata & Record<string, any>;
  const rewritten: string[] = [];
  if (conn.config.backchannelOrigin) {
    const front = new URL(metadata.issuer).origin;
    for (const k of BACKCHANNEL_ENDPOINTS) {
      const v = metadata[k];
      if (typeof v === 'string' && v.startsWith(front)) {
        (metadata as any)[k] = conn.config.backchannelOrigin + v.slice(front.length);
        rewritten.push(k);
      }
    }
  }
  return { url, metadata, rewritten, expectedIssuer: p.oidc.issuer(conn.config) };
}

async function build(conn: Connection<OidcConnConfig>, publicClient: boolean) {
  const { metadata } = await fetchDiscovery(conn);
  const c = conn.config;
  let auth: client.ClientAuth;
  if (publicClient || c.clientAuth === 'none') auth = client.None();
  else if (c.clientAuth === 'client_secret_basic') auth = client.ClientSecretBasic(c.clientSecret);
  else if (c.clientAuth === 'private_key_jwt') {
    const cert = clientCert(conn.slug);
    const key = await importPKCS8(cert.keyPem, 'RS256');
    auth = client.PrivateKeyJwt(key, {
      [client.modifyAssertion]: (header, payload) => {
        // Entra identifies the certificate by its SHA-1 thumbprint (x5t) and expects aud = token endpoint.
        header.x5t = cert.info.x5t;
        payload.aud = metadata.token_endpoint;
      },
    });
  } else auth = client.ClientSecretPost(c.clientSecret);
  const config = new client.Configuration(metadata, c.clientId, publicClient ? {} : c.clientSecret ? { client_secret: c.clientSecret } : {}, auth);
  const endpoints = [metadata.issuer, metadata.token_endpoint, metadata.jwks_uri].filter(Boolean) as string[];
  if (endpoints.some((u) => u.startsWith('http:'))) client.allowInsecureRequests(config);
  config.timeout = 15;
  return config;
}

export function getOidcConfiguration(conn: Connection<OidcConnConfig>, opts: { publicClient?: boolean } = {}) {
  const key = `${conn.slug}:${opts.publicClient ? 'public' : 'confidential'}`;
  const hash = JSON.stringify(conn.config);
  const hit = cache.get(key);
  if (hit && hit.hash === hash) return hit.config;
  const config = build(conn, !!opts.publicClient);
  cache.set(key, { hash, config });
  config.catch(() => cache.delete(key));
  return config;
}

export function invalidateOidc(slug?: string) {
  for (const k of [...cache.keys()]) if (!slug || k.startsWith(`${slug}:`)) cache.delete(k);
}

/** Pulls the interesting fields out of openid-client / oauth4webapi errors for the trace. */
export function describeOidcError(e: any) {
  return {
    name: e?.name,
    message: e?.message,
    code: e?.code,
    error: e?.error ?? e?.cause?.error,
    error_description: e?.error_description ?? e?.cause?.error_description,
    status: e?.status,
    body: e?.cause && typeof e.cause === 'object' && !(e.cause instanceof Error) ? e.cause : undefined,
  };
}

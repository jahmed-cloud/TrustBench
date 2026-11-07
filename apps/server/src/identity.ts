// A protocol-neutral view of "who signed in", built from OIDC claims, SAML attributes,
// a Kerberos principal or a SCIM-provisioned user. RBAC evaluates this shape only.
import 'express-session';
import type { Request } from 'express';
import { getProvider } from './providers/index.ts';
import type { SamlConnConfig } from './providers/types.ts';

export type Identity = {
  key: string;
  protocol: 'oidc' | 'saml' | 'kerberos' | 'scim';
  connection: string;
  provider: string;
  subject: string;
  name?: string;
  email?: string;
  roles: string[];
  groups: string[];
  claims: Record<string, unknown>;
  signedInAt: string;
  notes?: string[];
  oidc?: {
    idToken?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenType?: string;
    scope?: string;
    expiresAt?: number;
    idTokenClaims?: Record<string, unknown>;
    accessTokenClaims?: Record<string, unknown> | null;
    accessTokenHeader?: Record<string, unknown> | null;
    groupsOverage?: boolean;
    refreshedAt?: string;
  };
  saml?: {
    issuer: string;
    nameID: string;
    nameIDFormat: string;
    sessionIndex?: string;
    idpInitiated: boolean;
    inspection?: unknown;
    checks?: unknown;
    responseXml?: string;
    assertionXml?: string;
  };
};

export type OAuthToken = { kind: string; accessToken: string; claims: Record<string, unknown> | null; scope?: string; expiresAt?: number; obtainedAt: string; refreshToken?: string };

declare module 'express-session' {
  interface SessionData {
    identities?: Record<string, Identity>;
    oidcTx?: Record<string, { slug: string; nonce: string; codeVerifier?: string; maxAge?: number; createdAt: number; redirectUri: string; options: Record<string, string> }>;
    oauth?: Record<string, Record<string, OAuthToken>>;
    deviceFlows?: string[];
    samlLogoutPending?: Record<string, string>;
  }
}

export const identityKey = (protocol: string, slug: string) => `${protocol}:${slug}`;

export function sessionIdentities(req: Request): Identity[] {
  return Object.values(req.session.identities ?? {});
}

export function putIdentity(req: Request, identity: Identity) {
  req.session.identities = { ...(req.session.identities ?? {}), [identity.key]: identity };
}

export function removeIdentity(req: Request, key: string) {
  const ids = { ...(req.session.identities ?? {}) };
  const existed = key in ids;
  delete ids[key];
  req.session.identities = ids;
  return existed;
}

const toArray = (v: unknown): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);

export function normalizeOidc(provider: string, slug: string, claims: Record<string, any>, accessClaims?: Record<string, any> | null) {
  // Entra puts app roles in "roles"; Keycloak (via the realm's mapper) does too.
  const roles = [...new Set([...toArray(claims.roles), ...toArray(accessClaims?.roles)])];
  const groups = toArray(claims.groups);
  const notes: string[] = [];
  const groupsOverage = Boolean(claims.hasgroups || claims._claim_names?.groups);
  if (groupsOverage) notes.push('Groups overage: the token has too many groups, so Entra sent _claim_names/hasgroups instead. Use "Fetch groups from Graph".');
  return {
    key: identityKey('oidc', slug),
    protocol: 'oidc' as const,
    connection: slug,
    provider,
    subject: String(claims.sub ?? ''),
    name: claims.name ?? claims.preferred_username,
    email: claims.email ?? claims.preferred_username ?? claims.upn,
    roles,
    groups,
    claims,
    notes,
    groupsOverage,
  };
}

export function normalizeSaml(provider: string, slug: string, conf: SamlConnConfig, profile: { nameID: string; attributes: Record<string, unknown> }) {
  const p = getProvider(provider).saml;
  const attrs = profile.attributes;
  const pick = (names: string[]) => names.map((n) => toArray(attrs[n])[0]).find(Boolean);
  const roleAttr = conf.roleAttribute || p.roleAttribute;
  const groupAttr = conf.groupAttribute || p.groupAttribute;
  return {
    key: identityKey('saml', slug),
    protocol: 'saml' as const,
    connection: slug,
    provider,
    subject: profile.nameID,
    name: pick(p.nameAttributes) ?? profile.nameID,
    email: pick(p.emailAttributes),
    roles: toArray(attrs[roleAttr]),
    groups: toArray(attrs[groupAttr]),
    claims: attrs,
  };
}

export function summarize(i: Identity) {
  return {
    key: i.key,
    protocol: i.protocol,
    connection: i.connection,
    provider: i.provider,
    subject: i.subject,
    name: i.name,
    email: i.email,
    roles: i.roles,
    groups: i.groups,
    signedInAt: i.signedInAt,
    expiresAt: i.oidc?.expiresAt,
  };
}

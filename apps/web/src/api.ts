// Tiny fetch wrapper + shared types for the lab server API.
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  status: number;
  body: any;
  constructor(message: string, status: number, body: any) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

type Init = { method?: string; body?: unknown };

/** Returns status + parsed body without throwing on 4xx (for pages that teach 401/403). */
export async function apiRaw<T = any>(path: string, init: Init = {}): Promise<{ status: number; ok: boolean; body: T; headers: Headers }> {
  const hasBody = init.body !== undefined;
  const resp = await fetch(path, {
    method: init.method ?? (hasBody ? 'POST' : 'GET'),
    headers: hasBody ? { 'content-type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await resp.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: resp.status, ok: resp.ok, body, headers: resp.headers };
}

export async function api<T = any>(path: string, init: Init = {}): Promise<T> {
  const r = await apiRaw<T>(path, init);
  if (!r.ok) throw new ApiError((r.body as any)?.error ?? `HTTP ${r.status}`, r.status, r.body);
  return r.body;
}

export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (n === seq.current) {
        setData(d);
        setError(undefined);
      }
    } catch (e: any) {
      if (n === seq.current) setError(e.message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Runs an async action and tracks busy/error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const run = useCallback(async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await fn();
    } catch (e: any) {
      setError(e.message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

// ------------------------------------------------------------------ types

export type FieldDef = {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'select' | 'checkbox' | 'textarea' | 'number';
  help?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
};

export type Provider = {
  id: string;
  label: string;
  description: string;
  oidc: { fields: FieldDef[]; defaults: Record<string, unknown>; capabilities: Capabilities };
  saml: { fields: FieldDef[]; defaults: Record<string, unknown> };
};

export type Capabilities = { obo: boolean; deviceCode: boolean; frontChannelLogout: boolean; graph: boolean; refreshUpscope: boolean };

export type SetupItem = { label: string; value: string; where: string; kind?: 'url' | 'text' | 'download' };

export type Connection = {
  slug: string;
  provider: string;
  protocol: 'oidc' | 'saml';
  name: string;
  config: Record<string, any>;
  createdAt: string;
  updatedAt: string;
  status: { configured: boolean; missing: string[] };
  endpoints: Record<string, string>;
  capabilities?: Capabilities;
  setup?: SetupItem[];
};

export type IdentitySummary = {
  key: string;
  protocol: 'oidc' | 'saml' | 'kerberos' | 'scim';
  connection: string;
  provider: string;
  subject: string;
  name?: string;
  email?: string;
  roles: string[];
  groups: string[];
  signedInAt: string;
  expiresAt?: number;
};

export type ExplainedClaim = { name: string; value: unknown; meaning?: string; hint?: string };

export type Identity = IdentitySummary & {
  claims: Record<string, unknown>;
  notes?: string[];
  explainedClaims: ExplainedClaim[];
  explainedAccessClaims?: ExplainedClaim[];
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
    inspection?: any;
    checks?: Check[];
    responseXml?: string;
    assertionXml?: string;
  };
};

export type Check = { id: string; label: string; status: 'pass' | 'fail' | 'warn' | 'info'; detail: string };

export type OAuthToken = { kind: string; accessToken: string; claims: Record<string, unknown> | null; scope?: string; expiresAt?: number; obtainedAt: string; refreshToken?: string };

export type State = { publicBaseUrl: string; connections: Connection[]; identities: IdentitySummary[]; providers: Provider[] };

export type TraceEvent = {
  id: number;
  ts: string;
  correlationId?: string | null;
  connection?: string | null;
  protocol: string;
  step: string;
  direction?: string | null;
  level: 'info' | 'success' | 'warn' | 'error';
  summary: string;
  payload?: any;
};

export type Decision = {
  resource: string;
  resourceName: string;
  allowed: boolean;
  requiredAnyOf: string[];
  effectiveRoles: Array<{ role: string; source: string }>;
  matched: string[];
  reason: string;
};

export type RbacSubject = { key: string; protocol: string; connection: string; subject: string; name?: string; roles: string[]; groups: string[]; label: string };

export type Resource = { id: string; name: string; description: string; anyOf: string[] };
export type Policy = { resources: Resource[]; groupRoleMap: Record<string, string[]>; kerberosRoleMap: Record<string, string[]> };

// ------------------------------------------------------------------ helpers

export function decodeJwt(token?: string | null): { header: any; payload: any } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  const dec = (s: string) => {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  };
  try {
    return { header: dec(parts[0]!), payload: dec(parts[1]!) };
  } catch {
    return null;
  }
}

export const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) u.set(k, v === true ? '1' : String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
};

export const fmtTime = (iso?: string | number) => (iso ? new Date(iso).toLocaleTimeString() : '');
export const fmtDateTime = (iso?: string | number) => (iso ? new Date(iso).toLocaleString() : '');

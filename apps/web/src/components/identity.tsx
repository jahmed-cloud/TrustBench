// Claim tables, token boxes, connection picker and break-it drill toggles shared by the protocol pages.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, decodeJwt, useApi, type Connection, type ExplainedClaim, type State } from '../api.ts';
import { Alert, Badge, Card, CopyButton, Json, Toggle } from './ui.tsx';

export function ClaimsTable({ claims, highlight = [] }: { claims: ExplainedClaim[]; highlight?: string[] }) {
  if (!claims.length) return <div className="muted">No claims.</div>;
  return (
    <div className="overflow-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th className="w-40">Claim</th>
            <th>Value</th>
            <th className="w-[40%]">What it means</th>
          </tr>
        </thead>
        <tbody>
          {claims.map((c) => (
            <tr key={c.name} className={highlight.includes(c.name) ? 'bg-indigo-50/60' : ''}>
              <td className="mono font-semibold text-slate-800">{c.name}</td>
              <td className="mono break-all text-slate-900">
                {typeof c.value === 'string' ? c.value : JSON.stringify(c.value)}
                {c.hint && <div className="text-[11px] text-slate-500">{c.hint}</div>}
              </td>
              <td className="text-xs text-slate-600">{c.meaning ?? <span className="text-slate-400">-</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Explains claims client-side using the server's claim dictionary. */
export function useClaimDictionary() {
  return useApi<Record<string, string>>('/api/tools/claims').data ?? {};
}

export function explain(claims: Record<string, unknown> | null | undefined, dict: Record<string, string>): ExplainedClaim[] {
  if (!claims) return [];
  return Object.entries(claims).map(([name, value]) => ({
    name,
    value,
    meaning: dict[name] ?? (name.startsWith('xms_') ? 'Microsoft extension claim.' : undefined),
    hint: ['exp', 'iat', 'nbf', 'auth_time'].includes(name) && typeof value === 'number' ? new Date(value * 1000).toLocaleString() : undefined,
  }));
}

export function TokenBox({ label, token, note }: { label: string; token?: string; note?: string }) {
  const [show, setShow] = useState(false);
  if (!token) return null;
  const jwt = decodeJwt(token);
  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-1.5">
        <div className="text-sm font-semibold text-slate-800">
          {label} {jwt ? <Badge tone="slate">JWT · {jwt.header.alg}</Badge> : <Badge tone="amber">opaque</Badge>}
        </div>
        <div className="flex gap-1">
          {jwt && (
            <Link className="btn-ghost btn-sm" to="/tools" state={{ jwt: token }}>
              Open in JWT tool
            </Link>
          )}
          <button type="button" className="btn-ghost btn-sm" onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Show'} raw
          </button>
          <CopyButton value={token} />
        </div>
      </div>
      {note && <div className="px-3 pt-2 text-xs text-slate-500">{note}</div>}
      {show && (
        <div className="p-3">
          <TokenColored token={token} />
          {jwt && (
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <div>
                <div className="label">Header</div>
                <Json value={jwt.header} maxHeight="max-h-48" />
              </div>
              <div>
                <div className="label">Payload</div>
                <Json value={jwt.payload} maxHeight="max-h-48" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function TokenColored({ token }: { token: string }) {
  const parts = token.split('.');
  const colors = ['text-rose-300', 'text-violet-300', 'text-sky-300'];
  return (
    <pre className="pre max-h-40">
      {parts.map((p, i) => (
        <span key={i}>
          <span className={colors[i] ?? 'text-slate-100'}>{p}</span>
          {i < parts.length - 1 && <span className="text-slate-400">.</span>}
        </span>
      ))}
    </pre>
  );
}

/** Connection selector bound to ?conn= in the URL. */
export function useConnection(protocol: 'oidc' | 'saml') {
  const [params, setParams] = useSearchParams();
  const state = useApi<State>('/api/state');
  const list = (state.data?.connections ?? []).filter((c) => c.protocol === protocol);
  const wanted = params.get('conn');
  const conn = list.find((c) => c.slug === wanted) ?? list.find((c) => c.status.configured) ?? list[0];
  const select = (slug: string) => {
    const p = new URLSearchParams(params);
    p.set('conn', slug);
    p.delete('status');
    p.delete('event');
    setParams(p, { replace: true });
  };
  return { conn, list, select, state };
}

export function ConnectionPicker({ list, conn, select }: { list: Connection[]; conn?: Connection; select: (slug: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="label mb-0">Connection</span>
      <select className="input w-auto" value={conn?.slug ?? ''} onChange={(e) => select(e.target.value)}>
        {list.map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.name} ({c.slug}){c.status.configured ? '' : ' - not configured'}
          </option>
        ))}
      </select>
      {conn && (
        <Link className="btn-ghost btn-sm" to={`/connections?edit=${conn.slug}`}>
          Edit
        </Link>
      )}
    </div>
  );
}

export function NotConfigured({ conn }: { conn: Connection }) {
  if (conn.status.configured) return null;
  return (
    <Alert tone="amber" title={`"${conn.name}" is not configured yet`}>
      Missing: {conn.status.missing.join(', ')}.{' '}
      <Link className="font-semibold underline" to={`/connections?edit=${conn.slug}`}>
        Configure it
      </Link>{' '}
      {conn.provider === 'keycloak' ? '- or start the offline IdP: docker compose --profile test up -d' : '- the Connections page shows exactly what to register in Entra.'}
    </Alert>
  );
}

type DrillInfo = Record<string, { protocol: string; label: string; expect: string }>;

export function DrillsCard({ slug, protocol }: { slug: string; protocol: 'oidc' | 'saml' }) {
  const [drills, setDrills] = useState<Record<string, boolean>>({});
  const [info, setInfo] = useState<DrillInfo>({});
  useEffect(() => {
    api<{ drills: Record<string, boolean>; info: DrillInfo }>(`/api/drills/${slug}`).then((d) => {
      setDrills(d.drills);
      setInfo(d.info);
    });
  }, [slug]);
  const entries = Object.entries(info).filter(([, v]) => v.protocol === protocol);
  const set = async (k: string, v: boolean) => {
    const d = await api<{ drills: Record<string, boolean> }>(`/api/drills/${slug}`, { method: 'PUT', body: { ...drills, [k]: v } });
    setDrills(d.drills);
  };
  const active = entries.filter(([k]) => drills[k]).length;
  return (
    <Card title={<>Break-it drills {active > 0 && <Badge tone="red">{active} on</Badge>}</>}>
      <p className="muted mb-3">Deliberately misconfigure this connection, run the flow, and practise reading the failure. Reset turns all drills off.</p>
      <div className="space-y-3">
        {entries.map(([k, v]) => (
          <Toggle key={k} checked={!!drills[k]} onChange={(x) => void set(k, x)} label={v.label} help={`Expect: ${v.expect}`} />
        ))}
      </div>
    </Card>
  );
}

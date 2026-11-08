import { useEffect, useState, type ReactNode } from 'react';
import type { Check } from '../api.ts';
import { PageHelp } from './PageHelp.tsx';

export function Card({ title, actions, children, className = '', bodyClass = 'card-b' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-h">
          <h2 className="h2">{title}</h2>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** Page title, one-line purpose and actions; the "How to use this page" panel (site.ts) sits under it. */
export function PageHeader({ title, subtitle, actions, help = true }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; help?: boolean }) {
  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="h1">{title}</h1>
          {subtitle && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {help && <PageHelp />}
    </div>
  );
}

const TONES = {
  green: 'bg-emerald-100 text-emerald-800',
  red: 'bg-rose-100 text-rose-800',
  amber: 'bg-amber-100 text-amber-800',
  blue: 'bg-sky-100 text-sky-800',
  indigo: 'bg-indigo-100 text-indigo-800',
  slate: 'bg-slate-100 text-slate-700',
  violet: 'bg-violet-100 text-violet-800',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'slate', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`chip ${TONES[tone]}`} title={title}>
      {children}
    </span>
  );
}

export const PROTOCOL_TONE: Record<string, Tone> = { oidc: 'indigo', oauth2: 'blue', saml: 'violet', kerberos: 'amber', scim: 'green', rbac: 'slate', admin: 'slate', 'entra-admin': 'blue', lifecycle: 'green' };

export function Alert({ tone = 'blue', title, children }: { tone?: 'blue' | 'green' | 'red' | 'amber'; title?: ReactNode; children?: ReactNode }) {
  const cls = { blue: 'border-sky-200 bg-sky-50 text-sky-900', green: 'border-emerald-200 bg-emerald-50 text-emerald-900', red: 'border-rose-200 bg-rose-50 text-rose-900', amber: 'border-amber-200 bg-amber-50 text-amber-900' }[tone];
  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${cls}`}>
      {title && <div className="font-semibold">{title}</div>}
      {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
    </div>
  );
}

export function ErrorText({ error }: { error?: string }) {
  return error ? <Alert tone="red">{error}</Alert> : null;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost btn-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          const ta = document.createElement('textarea');
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
    >
      {done ? '✓ Copied' : label}
    </button>
  );
}

export function CopyField({ label, value, where, href }: { label: string; value: string; where?: string; href?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-600">{label}</div>
        <div className="flex items-center gap-1">
          {href && (
            <a className="btn-ghost btn-sm" href={href}>
              Download
            </a>
          )}
          <CopyButton value={value} />
        </div>
      </div>
      <div className="mono mt-0.5 break-all text-slate-900">{value || <span className="text-slate-400">(not set)</span>}</div>
      {where && <div className="mt-1 text-xs text-slate-500">→ {where}</div>}
    </div>
  );
}

export function Json({ value, className = '', maxHeight = 'max-h-96' }: { value: unknown; className?: string; maxHeight?: string }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return <pre className={`pre ${maxHeight} ${className}`}>{text}</pre>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: ReactNode }>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mb-3 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-medium ${value === t.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {help && <span className="mt-1 block text-xs text-slate-500">{help}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, help }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; help?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium text-slate-800">{label}</span>
        {help && <span className="block text-xs text-slate-500">{help}</span>}
      </span>
    </label>
  );
}

export function KV({ rows }: { rows: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[minmax(110px,max-content)_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="min-w-0 break-all text-slate-900">{v ?? <span className="text-slate-400">-</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">{children}</div>;
}

const CHECK_STYLE: Record<Check['status'], [string, string]> = {
  pass: ['✓', 'text-emerald-600'],
  fail: ['✗', 'text-rose-600'],
  warn: ['!', 'text-amber-600'],
  info: ['i', 'text-sky-600'],
};

export function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="space-y-1.5">
      {checks.map((c) => (
        <li key={c.id} className="flex gap-2 text-sm">
          <span className={`w-4 shrink-0 text-center font-bold ${CHECK_STYLE[c.status][1]}`}>{CHECK_STYLE[c.status][0]}</span>
          <span>
            <span className="font-medium text-slate-800">{c.label}</span>
            <span className="block text-xs text-slate-500">{c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RoleChips({ roles, empty = 'none' }: { roles: string[]; empty?: string }) {
  if (!roles.length) return <span className="text-xs text-slate-400">{empty}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Badge key={r} tone="indigo">
          {r}
        </Badge>
      ))}
    </span>
  );
}

export function Countdown({ until }: { until?: number }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!until) return <span className="text-slate-400">unknown</span>;
  const s = Math.round((until - Date.now()) / 1000);
  if (s <= 0) return <Badge tone="red">expired</Badge>;
  const m = Math.floor(s / 60);
  return <Badge tone={s < 300 ? 'amber' : 'green'}>{m > 0 ? `${m}m ${s % 60}s` : `${s}s`} left</Badge>;
}

export function Spinner() {
  return <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent align-[-2px]" />;
}

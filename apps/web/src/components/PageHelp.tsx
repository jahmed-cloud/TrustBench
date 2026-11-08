// In-page help: a collapsible "How to use this page" panel under each page title, driven by site.ts.
// Open/closed is remembered per page in localStorage. The header "Help" button and the "?" key toggle it.
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useApi } from '../api.ts';
import { pageFor, type PageHelpInfo } from '../site.ts';

const KEY = 'trustbench.help.open';

type HelpCtx = { isOpen: (path: string) => boolean; toggle: (path: string, open?: boolean) => void };
const Ctx = createContext<HelpCtx>({ isOpen: () => false, toggle: () => undefined });

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function HelpProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string[]>(load);
  const toggle = useCallback((path: string, want?: boolean) => {
    setOpen((cur) => {
      const has = cur.includes(path);
      const next = (want ?? !has) ? (has ? cur : [...cur, path]) : cur.filter((p) => p !== path);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* private mode: keep it in memory */
      }
      return next;
    });
  }, []);
  const value = useMemo<HelpCtx>(() => ({ isOpen: (p) => open.includes(p), toggle }), [open, toggle]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useHelp = () => useContext(Ctx);

/** The help key for a path: the page it belongs to (so /labs/x has no panel of its own). */
export function helpPathFor(path: string) {
  const page = pageFor(path);
  return page?.help && page.to === path ? page.to : undefined;
}

/** Renders **bold**, `code` and [label](href) in help strings. Internal links use the router. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\*[^*]+\*)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('**') && p.endsWith('**')) return <b key={i} className="font-semibold text-slate-900">{p.slice(2, -2)}</b>;
        if (p.startsWith('`') && p.endsWith('`')) return <code key={i} className="rounded bg-white/80 px-1 py-0.5 font-mono text-[12px] text-slate-800 ring-1 ring-slate-200">{p.slice(1, -1)}</code>;
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
        if (link) return <HelpAnchor key={i} href={link[2]!}>{link[1]}</HelpAnchor>;
        if (p.length > 2 && p.startsWith('*') && p.endsWith('*')) return <i key={i}>{p.slice(1, -1)}</i>;
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}

function HelpAnchor({ href, children }: { href: string; children: ReactNode }) {
  const cls = 'font-medium text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900';
  return href.startsWith('/') ? (
    <Link className={cls} to={href}>
      {children}
    </Link>
  ) : (
    <a className={cls} href={href} target="_blank" rel="noreferrer">
      {children}
      <span aria-hidden> ↗</span>
    </a>
  );
}

type LabSummary = { id: string; title: string; completed: number; total: number };

export function PageHelp() {
  const { pathname } = useLocation();
  const { isOpen, toggle } = useHelp();
  const key = helpPathFor(pathname);
  const page = key ? pageFor(key) : undefined;
  const help = page?.help;
  if (!key || !help) return null;
  const open = isOpen(key);
  return (
    <div className={`mt-3 rounded-xl border ${open ? 'border-indigo-200 bg-indigo-50/70' : 'border-dashed border-slate-300 bg-white/60'}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="page-help"
        onClick={() => toggle(key)}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-slate-700 hover:bg-indigo-50"
      >
        <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full bg-indigo-600 text-[11px] font-bold text-white">?</span>
        <span className="font-medium text-indigo-800">How to use this page</span>
        <span className="hidden text-xs text-slate-500 sm:inline">
          {help.steps.length} steps{help.labs?.length ? ` · ${help.labs.length} related lab${help.labs.length > 1 ? 's' : ''}` : ''}
        </span>
        <span className="ml-auto whitespace-nowrap text-xs font-medium text-indigo-700">{open ? 'Hide ▴' : 'Show ▾'}</span>
      </button>
      {open && <HelpBody id="page-help" help={help} />}
    </div>
  );
}

function HelpBody({ id, help }: { id: string; help: PageHelpInfo }) {
  const labs = useApi<LabSummary[]>(help.labs?.length ? '/api/labs' : null);
  const byId = new Map((labs.data ?? []).map((l) => [l.id, l]));
  const side = (help.tips?.length ?? 0) + (help.labs?.length ?? 0) + (help.refs?.length ?? 0) > 0;
  return (
    <div id={id} className={`grid gap-4 border-t border-indigo-100 px-4 pt-3 pb-4 text-sm text-slate-700 ${side ? 'lg:grid-cols-5' : ''}`}>
      <div className="lg:col-span-3">
        <p className="text-slate-700">
          <Rich text={help.intro} />
        </p>
        <ol className="mt-3 space-y-2">
          {help.steps.map((s, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200">{i + 1}</span>
              <span>
                <Rich text={s} />
              </span>
            </li>
          ))}
        </ol>
      </div>
      {side && (
        <div className="space-y-3 lg:col-span-2">
          {!!help.tips?.length && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Good to know</div>
              <ul className="space-y-1.5">
                {help.tips.map((t, i) => (
                  <li key={i} className="flex gap-2">
                    <span aria-hidden className="text-amber-500">◆</span>
                    <span>
                      <Rich text={t} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!help.labs?.length && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Practise it</div>
              <ul className="space-y-1">
                {help.labs.map((labId) => {
                  const l = byId.get(labId);
                  const done = !!l && l.total > 0 && l.completed >= l.total;
                  return (
                    <li key={labId} className="flex gap-2">
                      <span aria-hidden className={done ? 'text-emerald-600' : 'text-slate-400'}>{done ? '✓' : '📘'}</span>
                      <HelpAnchor href={`/labs/${labId}`}>{l?.title ?? labId}</HelpAnchor>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {!!help.refs?.length && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Read the source</div>
              <ul className="space-y-1">
                {help.refs.map((r) => (
                  <li key={r.href}>
                    <HelpAnchor href={r.href}>{r.label}</HelpAnchor>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Header button: toggles the help panel of the current page (and scrolls to it). */
export function HelpButton() {
  const { pathname } = useLocation();
  const { isOpen, toggle } = useHelp();
  const key = helpPathFor(pathname);
  useEffect(() => {
    if (!key) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      toggle(key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [key, toggle]);
  if (!key) return null;
  const open = isOpen(key);
  return (
    <button
      type="button"
      className={open ? 'btn-secondary border-indigo-300 bg-indigo-50 text-indigo-700' : 'btn-secondary'}
      aria-pressed={open}
      title="How to use this page (press ?)"
      onClick={() => {
        toggle(key);
        if (!open) window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    >
      <span aria-hidden>?</span> Help
    </button>
  );
}

export function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

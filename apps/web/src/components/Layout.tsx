import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { api, useApi, type State } from '../api.ts';
import { NAV, pageFor } from '../site.ts';
import { AUTHOR, EXTERNAL } from '../author.ts';
import { Alert, Badge, PROTOCOL_TONE, Spinner, Toggle } from './ui.tsx';
import { useTrace, useTraceEffect } from './trace.tsx';
import { JobSteps, useEntraJob, type Job } from './job.tsx';
import { HelpButton, HelpProvider } from './PageHelp.tsx';
import { CommandPalette, useCommandPalette } from './CommandPalette.tsx';

export function Layout({ children }: { children: ReactNode }) {
  const [resetOpen, setResetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const palette = useCommandPalette();
  const state = useApi<State>('/api/state');
  const loc = useLocation();
  // Keep the header's "who is signed in" fresh as flows complete.
  useTraceEffect((e) => /signed|validated|token|logout|reset/.test(e.step), () => void state.reload());

  const page = pageFor(loc.pathname);
  useEffect(() => {
    document.title = page ? (page.to === '/' ? 'TrustBench' : `${page.label} · TrustBench`) : 'TrustBench';
  }, [page]);
  // New page: close the mobile menu and start at the top.
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  const identities = state.data?.identities ?? [];
  return (
    <HelpProvider>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-slate-200 bg-white lg:flex">
          <SideNav onSearch={() => palette.setOpen(true)} />
        </aside>

        {menuOpen && (
          <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setMenuOpen(false)}>
            <div role="dialog" aria-modal="true" aria-label="Menu" className="flex h-full w-72 max-w-[85vw] bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
              <SideNav
                onSearch={() => {
                  setMenuOpen(false);
                  palette.setOpen(true);
                }}
                onClose={() => setMenuOpen(false)}
              />
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="bg-amber-100 px-4 py-1 text-center text-xs font-medium text-amber-900">
            Training lab - runs locally on 127.0.0.1. Use test tenants and test accounts only; never point it at production apps.
          </div>
          <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur">
            <button type="button" className="btn-ghost px-2 lg:hidden" aria-label="Open menu" onClick={() => setMenuOpen(true)}>
              <span aria-hidden className="text-lg leading-none">☰</span>
            </button>
            {page && (
              <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-1.5 text-sm md:flex">
                <span className="text-slate-400">{page.section}</span>
                <span aria-hidden className="text-slate-300">›</span>
                <Link to={page.to} className="truncate font-medium text-slate-700 hover:text-indigo-700">
                  {page.label}
                </Link>
              </nav>
            )}
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
              <span className={`text-xs font-semibold uppercase tracking-wide text-slate-400 ${identities.length ? '' : 'hidden sm:inline'}`}>Signed in</span>
              {identities.length === 0 && <span className="hidden text-sm text-slate-500 sm:inline">nobody (no test sessions)</span>}
              {identities.map((i) => (
                <Badge key={i.key} tone={PROTOCOL_TONE[i.protocol] ?? 'slate'} title={`${i.subject}\nroles: ${i.roles.join(', ') || 'none'}`}>
                  {i.protocol.toUpperCase()} · {i.connection} · {i.name ?? i.email ?? i.subject}
                </Badge>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="btn-ghost px-2 lg:hidden" aria-label="Jump to a page or lab" onClick={() => palette.setOpen(true)}>
                <span aria-hidden>⌕</span>
              </button>
              <HelpButton />
              <button type="button" className="btn-danger" onClick={() => setResetOpen(true)} title="One-click reset">
                ⟲ Reset lab
              </button>
            </div>
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-6">{children}</main>
          <footer className="border-t border-slate-200 px-4 py-3 text-center text-xs text-slate-500 lg:px-6">
            Built by {AUTHOR.name} ·{' '}
            <a className="text-indigo-600 hover:underline" href={AUTHOR.website} {...EXTERNAL}>
              {AUTHOR.websiteLabel}
            </a>
          </footer>
        </div>
        {resetOpen && <ResetDialog onClose={() => setResetOpen(false)} hasOidc={identities.some((i) => i.protocol === 'oidc')} />}
        {palette.open && <CommandPalette onClose={() => palette.setOpen(false)} />}
      </div>
    </HelpProvider>
  );
}

function SideNav({ onSearch, onClose }: { onSearch: () => void; onClose?: () => void }) {
  const { connected } = useTrace();
  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center gap-2 px-4 pt-4 pb-3">
        <Link to="/" className="flex min-w-0 flex-1 items-center gap-2" aria-label="TrustBench home">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-600 text-lg text-white">🔐</div>
          <div className="min-w-0">
            <div className="font-bold text-slate-900">TrustBench</div>
            <div className="truncate text-[11px] text-slate-500">SSO training lab · Entra ID first</div>
          </div>
        </Link>
        {onClose && (
          <button type="button" className="btn-ghost px-2" aria-label="Close menu" onClick={onClose}>
            ✕
          </button>
        )}
      </div>
      <div className="px-3 pb-1">
        <button
          type="button"
          onClick={onSearch}
          className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-sm text-slate-500 transition hover:border-indigo-300 hover:bg-white"
        >
          <span aria-hidden>⌕</span>
          <span className="flex-1">Jump to…</span>
          <kbd className="rounded border border-slate-200 bg-white px-1.5 text-[10px] text-slate-500">Ctrl K</kbd>
        </button>
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 pb-4">
        {NAV.map((g) => (
          <div key={g.title} className="mt-4">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.title}</div>
            <ul className="space-y-0.5">
              {g.items.map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.to === '/'}
                    title={i.blurb}
                    className={({ isActive }) =>
                      `relative flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition ${isActive ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'}`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span aria-hidden className="absolute inset-y-1.5 -left-3 w-1 rounded-r bg-indigo-600" />}
                        <span aria-hidden className="w-5 text-center">{i.icon}</span>
                        <span className="truncate">{i.label}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="space-y-1 border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
        <a className="inline-flex items-center gap-1.5 font-medium text-rose-600 hover:text-rose-700 hover:underline" href={AUTHOR.sponsor} {...EXTERNAL}>
          <span aria-hidden>♥</span> Sponsor
        </a>
        <div>
          <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          {connected ? 'Connected to lab server' : 'Connecting…'}
        </div>
        <div className="text-[11px] text-slate-400">
          <kbd className="rounded border border-slate-200 px-1">?</kbd> page help · <kbd className="rounded border border-slate-200 px-1">/</kbd> jump to
        </div>
      </div>
    </div>
  );
}

type ResetMode = 'lab' | 'factory' | 'everything';
type EntraStatus = { admin: { signedIn: boolean; upn?: string }; lab: { setUp: boolean; tenantId?: string } };

function ResetDialog({ onClose, hasOidc }: { onClose: () => void; hasOidc: boolean }) {
  const [mode, setMode] = useState<ResetMode>('lab');
  const [signOutIdp, setSignOutIdp] = useState(false);
  const [permanent, setPermanent] = useState(true);
  const [rebuild, setRebuild] = useState(false);
  const [testUsers, setTestUsers] = useState(true);
  const [signOutAdmin, setSignOutAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<any>();
  const entra = useApi<EntraStatus>('/api/entra-admin/status');
  const next = useRef<string | null>(null);
  const jobs = useEntraJob((j: Job) => {
    if (j.state === 'done' && next.current) window.location.href = next.current;
  });
  const adminIn = !!entra.data?.admin.signedIn;
  const job = result?.mode === 'everything' ? jobs.job : null;
  const running = job?.state === 'running';

  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const body = mode === 'everything' ? { mode, signOutIdp, permanent, rebuild, testUsers, signOutAdmin } : { mode, signOutIdp };
      const r = await api('/api/admin/reset', { body });
      setResult(r);
      if (mode === 'everything') {
        next.current = r.next ?? null;
        jobs.setJob(r.job);
        return;
      }
      if (r.next) {
        window.location.href = r.next;
        return;
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const option = (m: ResetMode, tone: string, children: ReactNode, disabled = false) => (
    <label className={`block rounded-lg border p-3 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${mode === m ? tone : 'border-slate-200'}`}>
      <input type="radio" className="mr-2 accent-indigo-600" checked={mode === m} disabled={disabled} onChange={() => setMode(m)} />
      {children}
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => (running ? undefined : onClose())}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-auto rounded-xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-semibold">Reset the lab</h2>
          <p className="muted">One click puts the lab back to a clean state so you can repeat an exercise.</p>
        </div>
        {!result ? (
          <div className="space-y-3 px-5 py-4">
            {option(
              'lab',
              'border-indigo-500 bg-indigo-50',
              <>
                <b>Reset lab state</b> <span className="text-xs text-slate-500">(recommended)</span>
                <ul className="mt-1 list-disc pl-9 text-sm text-slate-600">
                  <li>Signs out every test session (local logout)</li>
                  <li>Clears the protocol trace, SCIM users/groups and lab progress</li>
                  <li>Turns off all break-it drills</li>
                  <li>Re-creates the Kerberos realm and keytab from the seed</li>
                  <li>
                    <b>Keeps</b> your connections (Entra tenant, client IDs, secrets) and certificates
                  </li>
                </ul>
              </>,
            )}
            {option(
              'factory',
              'border-rose-500 bg-rose-50',
              <>
                <b>Factory reset</b>
                <p className="mt-1 pl-6 text-sm text-slate-600">
                  Everything above, plus deletes connections, generated certificates, the RBAC policy and the SCIM token, then re-creates defaults from <code>.env</code> and the bootstrap output. The Entra apps stay, and so do the certificates Entra holds a copy of.
                </p>
              </>,
            )}
            {option(
              'everything',
              'border-rose-600 bg-rose-50',
              <>
                <b>Everything, including Entra</b>
                <p className="mt-1 pl-6 text-sm text-slate-600">
                  Deletes the apps tagged <code>trustbench</code> and the <code>tb-</code> test users in Entra, then does a factory reset. Your setup app and the rest of the tenant are not touched.
                </p>
                {!adminIn && (
                  <p className="mt-1 pl-6 text-xs text-amber-700">
                    Needs an Entra admin: connect one on the{' '}
                    <a className="underline" href="/entra">
                      Entra ID admin
                    </a>{' '}
                    page.
                  </p>
                )}
                {adminIn && mode === 'everything' && (
                  <div className="mt-2 space-y-2 pl-6">
                    <Toggle checked={permanent} onChange={setPermanent} label="Delete permanently" help="Skip the 30-day recycle bin (Deleted applications / Deleted users) so a rebuild can reuse the identifiers." />
                    <Toggle checked={rebuild} onChange={setRebuild} label="Then set everything up again" help="Runs the one-button setup after the reset: new apps, new IDs." />
                    {rebuild && <Toggle checked={testUsers} onChange={setTestUsers} label="Create test users again" />}
                    <Toggle checked={signOutAdmin} onChange={setSignOutAdmin} label="Sign the Entra admin out at the end" />
                  </div>
                )}
              </>,
              !adminIn,
            )}
            <Toggle
              checked={signOutIdp}
              onChange={setSignOutIdp}
              label="Also sign out of the identity provider"
              help={
                hasOidc
                  ? 'A local reset does not end the Entra/Keycloak session cookie - without this, your next sign-in will be silent. This redirects you to the IdP logout page after the reset.'
                  : 'No OIDC session is active, so there is no IdP session to end from here.'
              }
            />
            {error && <Alert tone="red">{error}</Alert>}
          </div>
        ) : result.mode === 'everything' ? (
          <div className="space-y-2 px-5 py-4 text-sm">
            {job ? <JobSteps job={job} compact /> : <Spinner />}
            {job?.state === 'done' && next.current && <Alert tone="blue">Signing you out of the identity provider…</Alert>}
          </div>
        ) : (
          <div className="space-y-2 px-5 py-4 text-sm">
            <Alert tone="green" title={`${result.mode === 'factory' ? 'Factory' : 'Lab'} reset complete`} />
            <ul className="list-disc pl-5 text-slate-700">
              {Object.values(result.cleared ?? {}).map((v: any) => (
                <li key={String(v)}>{String(v)}</li>
              ))}
              <li>Kerberos: {String(result.kerberos)}</li>
            </ul>
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          {!result ? (
            <>
              <button type="button" className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className={mode === 'lab' ? 'btn-primary' : 'btn-danger'} onClick={go} disabled={busy || (mode === 'everything' && !adminIn)}>
                {busy && <Spinner />} {mode === 'factory' ? 'Factory reset' : mode === 'everything' ? 'Reset everything' : 'Reset lab'}
              </button>
            </>
          ) : (
            <button type="button" className="btn-primary" disabled={running} onClick={() => (window.location.href = '/?status=reset')}>
              {running ? (
                <>
                  <Spinner /> Working…
                </>
              ) : (
                'Done'
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

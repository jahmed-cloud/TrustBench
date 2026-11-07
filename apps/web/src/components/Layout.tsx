import { useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { api, useApi, type State } from '../api.ts';
import { Alert, Badge, PROTOCOL_TONE, Spinner, Toggle } from './ui.tsx';
import { useTrace, useTraceEffect } from './trace.tsx';
import { JobSteps, useEntraJob, type Job } from './job.tsx';

const NAV: Array<{ section: string; items: Array<{ to: string; label: string; icon: string }> }> = [
  { section: 'Lab', items: [
    { to: '/', label: 'Dashboard', icon: '◎' },
    { to: '/labs', label: 'Guided labs', icon: '📘' },
    { to: '/connections', label: 'Connections', icon: '🔌' },
    { to: '/entra', label: 'Entra ID admin', icon: '🏢' },
  ] },
  { section: 'Test protocols', items: [
    { to: '/test/oidc', label: 'OpenID Connect', icon: '🪪' },
    { to: '/test/oauth2', label: 'OAuth 2.0 flows', icon: '🔑' },
    { to: '/test/saml', label: 'SAML 2.0', icon: '📜' },
    { to: '/kerberos', label: 'Kerberos / SPNEGO', icon: '🎟' },
    { to: '/scim-lab', label: 'SCIM provisioning', icon: '👥' },
  ] },
  { section: 'Authorization', items: [
    { to: '/rbac', label: 'Role-based access', icon: '🛡' },
    { to: '/lifecycle', label: 'Roles & lifecycle', icon: '🔄' },
  ] },
  { section: 'Design', items: [{ to: '/flows', label: 'Flow designer', icon: '🧭' }] },
  { section: 'Troubleshoot', items: [
    { to: '/debug', label: 'Sign-in debugger', icon: '🩺' },
    { to: '/trace', label: 'Protocol trace', icon: '📡' },
    { to: '/tools', label: 'Decoder tools', icon: '🧰' },
  ] },
];

export function Layout({ children }: { children: ReactNode }) {
  const [resetOpen, setResetOpen] = useState(false);
  const state = useApi<State>('/api/state');
  const { connected } = useTrace();
  const loc = useLocation();
  // Keep the header's "who is signed in" fresh as flows complete.
  useTraceEffect((e) => /signed|validated|token|logout|reset/.test(e.step), () => void state.reload());

  const identities = state.data?.identities ?? [];
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-600 text-lg text-white">🔐</div>
          <div>
            <div className="font-bold text-slate-900">TrustBench</div>
            <div className="text-xs text-slate-500">Entra ID · OIDC · SAML · Kerberos · SCIM</div>
          </div>
        </div>
        <nav className="flex-1 overflow-auto px-2 pb-4">
          {NAV.map((g) => (
            <div key={g.section} className="mt-3">
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.section}</div>
              {g.items.map((i) => (
                <NavLink
                  key={i.to}
                  to={i.to}
                  end={i.to === '/'}
                  className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${isActive ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-700 hover:bg-slate-100'}`}
                >
                  <span className="w-5 text-center">{i.icon}</span>
                  {i.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500">
          <span className={`mr-1 inline-block h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} />
          {connected ? 'Connected to lab server' : 'Connecting…'}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="bg-amber-100 px-4 py-1 text-center text-xs font-medium text-amber-900">
          Training lab - runs locally on 127.0.0.1. Use test tenants and test accounts only; never point it at production apps.
        </div>
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur">
          <MobileNav current={loc.pathname} />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Signed in</span>
            {identities.length === 0 && <span className="text-sm text-slate-500">nobody (no test sessions)</span>}
            {identities.map((i) => (
              <Badge key={i.key} tone={PROTOCOL_TONE[i.protocol] ?? 'slate'} title={`${i.subject}\nroles: ${i.roles.join(', ') || 'none'}`}>
                {i.protocol.toUpperCase()} · {i.connection} · {i.name ?? i.email ?? i.subject}
              </Badge>
            ))}
          </div>
          <button type="button" className="btn-danger" onClick={() => setResetOpen(true)} title="One-click reset">
            ⟲ Reset lab
          </button>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
      </div>
      {resetOpen && <ResetDialog onClose={() => setResetOpen(false)} hasOidc={identities.some((i) => i.protocol === 'oidc')} />}
    </div>
  );
}

function MobileNav({ current }: { current: string }) {
  return (
    <select className="input w-auto lg:hidden" value={current} onChange={(e) => (window.location.href = e.target.value)}>
      {NAV.flatMap((g) => g.items).map((i) => (
        <option key={i.to} value={i.to}>
          {i.label}
        </option>
      ))}
    </select>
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

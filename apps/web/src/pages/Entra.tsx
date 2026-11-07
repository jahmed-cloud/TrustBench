// Entra ID admin: connect an admin, set up everything with one button, change settings, run drills, test, reset.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, qs, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, CheckList, CopyButton, CopyField, Empty, ErrorText, Field, KV, PageHeader, Spinner, Tabs, Toggle } from '../components/ui.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';
import { JobSteps, useEntraJob, type Job } from '../components/job.tsx';

// ------------------------------------------------------------------ types

type AdminStatus = { signedIn: false } | { signedIn: true; source: 'setup-app' | 'azure-cli'; tenantId: string; userId: string; upn: string; name: string; expiresAt: number; scopes: string[]; signedInAt: string };
type SetupApp = { configured: boolean; tenantId: string; clientId: string; clientSecret: string; redirectUri: string; permissions: Array<{ value: string; why: string }> };
type Status = { admin: AdminStatus; setupApp: SetupApp; lab: { setUp: boolean; tenantId?: string; createdAt?: string; createdBy?: string; scim?: boolean }; job: Job | null };
type CliStatus = { reachable: boolean; state: 'signed-out' | 'pending' | 'signed-in' | 'error' | 'unreachable'; message?: string; userCode?: string; verificationUri?: string; user?: string; error?: string };
type Feature = { id: string; label: string; status: 'ok' | 'maybe' | 'no'; need: string; detail: string };
type Preflight = { tenant: { id: string; name: string; defaultDomain: string }; me: { upn: string; displayName: string }; roles: string[]; scopes: string[]; source: string; features: Feature[] };
type Assignment = { id: string; principalId: string; principalDisplayName: string; principalType: string; role: string; me: boolean };
type Portal = { registration?: string; enterprise?: string; myApps?: string };
type AppInfo = { name: string; appId: string; objectId: string; servicePrincipalId?: string; portal: Portal; error?: string; assignments?: Assignment[]; settings: any };
type TestUser = { key: string; id: string; upn: string; displayName: string; role: string; password: string; portal: string };
type Drill = { id: string; app: string; label: string; expect: string; explain: string; test: string; broken: boolean };
type LabState =
  | { setUp: false }
  | { setUp: true; tenantId: string; createdAt: string; createdBy: string; apps: { web: AppInfo; api: AppInfo; saml: AppInfo; scim: AppInfo | null }; testUsers: TestUser[]; drills: Drill[] };
type LabReady = Extract<LabState, { setUp: true }>;

type TabId = 'connect' | 'setup' | 'roles' | 'settings' | 'test' | 'scim';

const ROLES = ['Lab.Admin', 'Lab.Editor', 'Lab.Viewer'];

// ------------------------------------------------------------------ page

export function EntraAdmin() {
  const [params, setParams] = useSearchParams();
  const status = useApi<Status>('/api/entra-admin/status');
  const signedIn = !!status.data?.admin.signedIn;
  const setUp = !!status.data?.lab.setUp;
  const lab = useApi<LabState>(signedIn && setUp ? '/api/entra-admin/state' : null);
  const jobs = useEntraJob(() => {
    void status.reload();
    void lab.reload();
  });
  const [tab, setTab] = useState<TabId>((params.get('tab') as TabId) || 'connect');

  // First load: pick a sensible tab.
  useEffect(() => {
    if (!status.data || params.get('tab')) return;
    setTab(!signedIn ? 'connect' : !setUp ? 'setup' : 'roles');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!status.data]);

  useTraceEffect((e) => e.step === 'admin.login.complete' || e.step === 'admin.logout', () => void status.reload());

  const error = params.get('error');
  const justSignedIn = params.get('signedIn') === '1';
  const clearParams = () => setParams({}, { replace: true });
  const reloadAll = () => {
    void status.reload();
    void lab.reload();
  };
  const startJob = async (path: string, body: unknown) => {
    const r = await api<{ job: Job }>(path, { body });
    jobs.setJob(r.job);
    setTab('setup');
  };

  const admin = status.data?.admin;
  const ready = lab.data?.setUp ? (lab.data as LabReady) : null;

  return (
    <div>
      <PageHeader
        title="Entra ID admin"
        subtitle={
          <>
            Sign in as an Entra admin, create and configure the TrustBench apps with one button, change settings, run break-it drills, test sign-in and reset. Every change is a Microsoft Graph call you can see in the trace. TrustBench only changes objects tagged <code>trustbench</code> and users named <code>tb-…</code>.
          </>
        }
        actions={
          admin?.signedIn ? (
            <div className="flex items-center gap-2">
              <Badge tone="green" title={`tenant ${admin.tenantId}`}>
                Admin: {admin.upn} · {admin.source === 'azure-cli' ? 'Azure CLI' : 'setup app'}
              </Badge>
              <button type="button" className="btn-secondary btn-sm" onClick={() => void api('/api/entra-admin/signout', { method: 'POST' }).then(reloadAll)}>
                Sign out admin
              </button>
            </div>
          ) : (
            <Badge tone="amber">No admin connected</Badge>
          )
        }
      />

      {error && (
        <div className="mb-4">
          <Alert tone="red" title="Admin sign-in failed">
            {error} <button type="button" className="ml-2 underline" onClick={clearParams}>dismiss</button>
          </Alert>
        </div>
      )}
      {justSignedIn && signedIn && (
        <div className="mb-4">
          <Alert tone="green" title="Admin signed in">
            Check the preflight below, then go to <b>Set up</b>. <button type="button" className="ml-2 underline" onClick={clearParams}>dismiss</button>
          </Alert>
        </div>
      )}
      {jobs.job?.state === 'running' && tab !== 'setup' && (
        <div className="mb-4">
          <Alert tone="blue" title={<span><Spinner /> A job is running</span>}>
            <button type="button" className="underline" onClick={() => setTab('setup')}>Show progress</button>
          </Alert>
        </div>
      )}

      <Tabs<TabId>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'connect', label: '1 · Connect admin' },
          { id: 'setup', label: '2 · Set up & apps' },
          { id: 'roles', label: 'Users & roles' },
          { id: 'settings', label: 'Settings & drills' },
          { id: 'test', label: 'Test sign-in' },
          { id: 'scim', label: 'SCIM' },
        ]}
      />

      {status.error && <ErrorText error={status.error} />}
      {!status.data ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {tab === 'connect' && <ConnectTab status={status.data} onChange={reloadAll} />}
          {tab === 'setup' && <SetupTab status={status.data} lab={ready} job={jobs.job} startJob={startJob} />}
          {tab !== 'connect' && tab !== 'setup' && (
            <NeedsLab signedIn={signedIn} setUp={setUp} loading={lab.loading && !lab.data} error={lab.error} goto={setTab}>
              {ready && tab === 'roles' && <RolesTab lab={ready} onState={(s) => lab.setData(s)} reload={() => void lab.reload()} />}
              {ready && tab === 'settings' && <SettingsTab lab={ready} onState={(s) => lab.setData(s)} reload={() => void lab.reload()} />}
              {ready && tab === 'test' && <TestTab lab={ready} />}
              {ready && tab === 'scim' && <ScimTab lab={ready} />}
            </NeedsLab>
          )}
          <TracePanel protocol="entra-admin" title="Microsoft Graph calls (live)" limit={60} />
        </div>
      )}
    </div>
  );
}

function NeedsLab({ signedIn, setUp, loading, error, goto, children }: { signedIn: boolean; setUp: boolean; loading: boolean; error?: string; goto: (t: TabId) => void; children: ReactNode }) {
  if (!signedIn)
    return (
      <Empty>
        Connect an Entra admin first. <button type="button" className="text-indigo-600 underline" onClick={() => goto('connect')}>Connect admin</button>
      </Empty>
    );
  if (!setUp)
    return (
      <Empty>
        The TrustBench apps do not exist in Entra yet. <button type="button" className="text-indigo-600 underline" onClick={() => goto('setup')}>Set up everything</button>
      </Empty>
    );
  if (error) return <ErrorText error={error} />;
  if (loading) return <Spinner />;
  return <>{children}</>;
}

// ------------------------------------------------------------------ 1 · connect

function ConnectTab({ status, onChange }: { status: Status; onChange: () => void }) {
  const admin = status.admin;
  return (
    <>
      {admin.signedIn && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Signed-in admin">
            <KV
              rows={[
                ['User', `${admin.name} (${admin.upn})`],
                ['Tenant', <span className="mono">{admin.tenantId}</span>],
                ['Signed in with', admin.source === 'azure-cli' ? 'Azure CLI (device code)' : 'TrustBench setup app (auth code + PKCE)'],
                ['Since', fmtDateTime(admin.signedInAt)],
              ]}
            />
            <p className="mt-3 text-xs text-slate-500">The admin token stays in the TrustBench server's memory: it is never stored in the database or sent to this browser. Restarting the server signs the admin out.</p>
          </Card>
          <PreflightCard />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <SetupAppCard setupApp={status.setupApp} signedIn={admin.signedIn} onChange={onChange} />
        <CliCard onSignedIn={onChange} signedIn={admin.signedIn} />
      </div>
    </>
  );
}

function PreflightCard() {
  const p = useApi<Preflight>('/api/entra-admin/preflight');
  return (
    <Card title="Preflight: what this admin can do" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void p.reload()}>Check again</button>}>
      <ErrorText error={p.error} />
      {!p.data ? (
        !p.error && <Spinner />
      ) : (
        <div className="space-y-3">
          <KV
            rows={[
              ['Tenant', `${p.data.tenant.name} · ${p.data.tenant.defaultDomain}`],
              ['Directory roles', p.data.roles.length ? p.data.roles.join(', ') : <span className="text-amber-700">none active (activate PIM roles first?)</span>],
            ]}
          />
          <CheckList checks={p.data.features.map((f) => ({ id: f.id, label: f.label, status: f.status === 'ok' ? 'pass' : f.status === 'maybe' ? 'warn' : 'fail', detail: f.status === 'ok' ? f.detail : `${f.detail} Needs: ${f.need}.` }))} />
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer">Graph permissions in the token (scp)</summary>
            <div className="mono mt-1">{p.data.scopes.join(' ')}</div>
          </details>
        </div>
      )}
    </Card>
  );
}

function SetupAppCard({ setupApp, signedIn, onChange }: { setupApp: SetupApp; signedIn: boolean; onChange: () => void }) {
  const [form, setForm] = useState({ tenantId: setupApp.tenantId, clientId: setupApp.clientId, clientSecret: setupApp.clientSecret });
  const a = useAction();
  const [saved, setSaved] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setSaved(false);
    setForm({ ...form, [k]: e.target.value });
  };
  const perms = setupApp.permissions.map((p) => p.value).join(' ');
  return (
    <Card title={<>A · Your setup app <Badge tone="green">recommended</Badge></>}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          Register one app by hand (about 2 minutes). You then sign in on the normal Microsoft page, with MFA, and TrustBench uses your delegated permissions. Reset never deletes this app: it is not tagged <code>trustbench</code>.
        </p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <a className="text-indigo-600 underline" href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade/quickStartType~/null/isMSAApp~/false" target="_blank" rel="noreferrer">
              App registrations → New registration
            </a>
            : name <b>TrustBench - Setup</b>, <i>Accounts in this organizational directory only</i>, redirect URI platform <b>Web</b>:
            <div className="mt-1">
              <CopyField label="Redirect URI (Web)" value={setupApp.redirectUri} />
            </div>
          </li>
          <li>
            <b>API permissions</b> → Add a permission → Microsoft Graph → <b>Delegated</b>. Add these, then <b>Grant admin consent</b>:
            <table className="tbl mt-1">
              <tbody>
                {setupApp.permissions.map((p) => (
                  <tr key={p.value}>
                    <td className="mono whitespace-nowrap">{p.value}</td>
                    <td className="text-xs text-slate-500">{p.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-1">
              <CopyButton value={perms} label="Copy all names" />
            </div>
          </li>
          <li>
            <b>Certificates &amp; secrets</b> → New client secret → copy the <b>Value</b> (not the Secret ID).
          </li>
          <li>Paste the IDs from the app's <b>Overview</b> page and the secret here:</li>
        </ol>
        <div className="grid gap-2 md:grid-cols-2">
          <Field label="Directory (tenant) ID">
            <input className="input" value={form.tenantId} onChange={set('tenantId')} placeholder="00000000-0000-0000-0000-000000000000" />
          </Field>
          <Field label="Application (client) ID">
            <input className="input" value={form.clientId} onChange={set('clientId')} placeholder="00000000-0000-0000-0000-000000000000" />
          </Field>
          <div className="md:col-span-2">
            <Field label="Client secret value">
              <input className="input" type="password" autoComplete="off" value={form.clientSecret} onChange={set('clientSecret')} />
            </Field>
          </div>
        </div>
        <ErrorText error={a.error} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                await api('/api/entra-admin/setup-app', { method: 'PUT', body: form });
                setSaved(true);
                onChange();
              })
            }
          >
            Save
          </button>
          <a className={`btn-primary ${setupApp.configured ? '' : 'pointer-events-none opacity-50'}`} href="/entra-admin/login">
            {signedIn ? 'Sign in again' : 'Sign in with Microsoft'}
          </a>
          {setupApp.configured && (
            <button type="button" className="btn-ghost" disabled={a.busy} onClick={() => void a.run(async () => { await api('/api/entra-admin/setup-app', { method: 'DELETE' }); setForm({ tenantId: '', clientId: '', clientSecret: '' }); onChange(); })}>
              Forget setup app
            </button>
          )}
          {saved && <span className="self-center text-emerald-700">Saved.</span>}
        </div>
      </div>
    </Card>
  );
}

function CliCard({ onSignedIn, signedIn }: { onSignedIn: () => void; signedIn: boolean }) {
  const [cli, setCli] = useState<CliStatus>();
  const [tenant, setTenant] = useState('');
  const a = useAction();
  const check = () => void api<CliStatus>('/api/entra-admin/cli/status').then(setCli, () => setCli({ reachable: false, state: 'unreachable' }));
  useEffect(check, []);
  useEffect(() => {
    if (cli?.state !== 'pending') return;
    const t = setInterval(async () => {
      const s = await api<CliStatus>('/api/entra-admin/cli/status').catch(() => null);
      if (!s) return;
      setCli(s);
      if (s.state === 'signed-in') onSignedIn();
    }, 3000);
    return () => clearInterval(t);
  }, [cli?.state, onSignedIn]);

  return (
    <Card title="B · Azure CLI (device code)">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          No app registration needed: the real Azure CLI signs you in with a device code inside the <code>entra-cli</code> container. The Azure CLI is a Microsoft app with a fixed set of Graph permissions, so admin consent or SCIM setup may still need option A.
        </p>
        {!cli ? (
          <Spinner />
        ) : !cli.reachable ? (
          <>
            <Alert tone="amber" title="The Azure CLI agent is not running">
              Start it (it is in the optional <code>tools</code> profile):
            </Alert>
            <pre className="pre">docker compose --profile tools up -d entra-cli</pre>
            <button type="button" className="btn-secondary btn-sm" onClick={check}>
              Check again
            </button>
          </>
        ) : cli.state === 'pending' ? (
          <div className="space-y-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
            <div>
              Open{' '}
              <a className="font-semibold text-indigo-700 underline" href={cli.verificationUri ?? 'https://microsoft.com/devicelogin'} target="_blank" rel="noreferrer">
                {cli.verificationUri ?? 'https://microsoft.com/devicelogin'}
              </a>{' '}
              and enter:
            </div>
            <div className="flex items-center gap-2">
              <span className="mono rounded bg-white px-3 py-1 text-lg font-bold tracking-widest">{cli.userCode ?? '…'}</span>
              {cli.userCode && <CopyButton value={cli.userCode} />}
            </div>
            <div className="text-xs text-slate-600">
              <Spinner /> Waiting for you to finish signing in…
            </div>
          </div>
        ) : cli.state === 'signed-in' ? (
          <Alert tone="green" title="Azure CLI signed in">
            {cli.user} {signedIn ? '' : '- refreshing…'}
          </Alert>
        ) : (
          <>
            {cli.state === 'error' && <Alert tone="red">{cli.error ?? cli.message}</Alert>}
            <Field label="Tenant (optional)" help="Tenant ID or domain. Leave empty to use your home tenant.">
              <input className="input" value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="contoso.onmicrosoft.com" />
            </Field>
            <ErrorText error={a.error} />
            <button type="button" className="btn-primary" disabled={a.busy} onClick={() => void a.run(async () => setCli(await api<CliStatus>('/api/entra-admin/cli/login', { body: { tenant } })))}>
              {a.busy && <Spinner />} Start device code sign-in
            </button>
          </>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ 2 · set up and apps

function SetupTab({ status, lab, job, startJob }: { status: Status; lab: LabReady | null; job: Job | null; startJob: (path: string, body: unknown) => Promise<void> }) {
  const a = useAction();
  const [testUsers, setTestUsers] = useState(true);
  const [scim, setScim] = useState(false);
  const [permanent, setPermanent] = useState(true);
  const running = job?.state === 'running';
  if (!status.admin.signedIn)
    return (
      <>
        {job && <Card title="Last job"><JobSteps job={job} /></Card>}
        <Empty>Connect an Entra admin first (tab 1).</Empty>
      </>
    );
  const options = (
    <div className="space-y-2">
      <Toggle checked={testUsers} onChange={setTestUsers} label="Create test users tb-admin, tb-editor, tb-viewer" help="On your default domain, with generated passwords, assigned Lab.Admin / Lab.Editor / Lab.Viewer on the web and SAML apps. Needs User Administrator." />
      <Toggle checked={scim} onChange={setScim} label="Configure SCIM provisioning to TrustBench" help="Needs the tunnel (docker compose --profile tunnel up -d) so Entra can reach /scim/v2. Skipped with a reason otherwise." />
    </div>
  );
  return (
    <>
      {job && (
        <Card title={running ? 'Progress' : 'Last job'}>
          <JobSteps job={job} />
          {job.state === 'done' && job.result?.testUsers?.length > 0 && <p className="mt-2 text-sm text-slate-600">Test user passwords are on the <b>Users &amp; roles</b> tab.</p>}
        </Card>
      )}
      <ErrorText error={a.error} />
      {!status.lab.setUp ? (
        <Card title="Set up everything">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2 text-sm text-slate-700">
              <p>One button does what the manual labs teach, through Microsoft Graph:</p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li><b>TrustBench - API</b>: scopes Lab.Read / Lab.Write, app roles for client credentials, api:// identifier, secret</li>
                <li><b>TrustBench - web</b> (OIDC): redirect + logout URLs, app roles Admin / Editor / Viewer, group and optional claims, public client flows, secret and certificate</li>
                <li><b>TrustBench - SAML</b>: non-gallery enterprise app with identifier, reply URL, roles, signing certificate, encryption certificate</li>
                <li>Admin consent, your own Lab.Admin assignment, then the IDs are imported into the <Link className="text-indigo-600 underline" to="/connections">connections</Link> and the SAML metadata is fetched</li>
              </ul>
            </div>
            <div className="space-y-3">
              {options}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary" disabled={running || a.busy} onClick={() => void a.run(() => startJob('/api/entra-admin/setup', { testUsers, scim }))}>
                  {running && <Spinner />} Set up everything
                </button>
                <button type="button" className="btn-secondary" disabled={running || a.busy} title="Adopt TrustBench apps that already exist (from an earlier run or the old script) and re-apply the blueprint" onClick={() => void a.run(() => startJob('/api/entra-admin/setup', { testUsers, scim, adopt: true }))}>
                  Repair / adopt existing
                </button>
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <>
          {lab ? <AppsCard lab={lab} /> : <Spinner />}
          <Card title="Maintenance">
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="space-y-2">
                <div className="font-semibold">Repair</div>
                <p className="text-sm text-slate-600">Re-applies the blueprint to the existing apps (URLs, roles, claims, consent, assignments) and creates fresh secrets. Use it after changing things in the portal.</p>
                {options}
                <button type="button" className="btn-secondary" disabled={running || a.busy} onClick={() => void a.run(() => startJob('/api/entra-admin/setup', { testUsers, scim, adopt: true }))}>
                  Repair
                </button>
              </div>
              <div className="space-y-2">
                <div className="font-semibold">Rebuild</div>
                <p className="text-sm text-slate-600">Deletes everything TrustBench created in Entra, then sets it up again with the options on the left. New app IDs.</p>
                <Toggle checked={permanent} onChange={setPermanent} label="Delete permanently" help="Skips the 30-day recycle bin so the same identifiers can be reused right away." />
                <button type="button" className="btn-secondary" disabled={running || a.busy} onClick={() => confirm('Delete and re-create all TrustBench apps and test users in Entra?') && void a.run(() => startJob('/api/entra-admin/rebuild', { permanent, testUsers, scim }))}>
                  Rebuild
                </button>
              </div>
              <div className="space-y-2">
                <div className="font-semibold text-rose-700">Delete everything in Entra</div>
                <p className="text-sm text-slate-600">Deletes the apps tagged <code>trustbench</code> and the <code>tb-</code> test users, and puts the entra connections back to their defaults. Your setup app and everything else in the tenant are left alone. The header's <b>Reset lab</b> → <i>Everything</i> also factory-resets the lab.</p>
                <button type="button" className="btn-danger" disabled={running || a.busy} onClick={() => confirm(`Delete all TrustBench apps and test users from Entra${permanent ? ' permanently' : ''}?`) && void a.run(() => startJob('/api/entra-admin/teardown', { permanent }))}>
                  Delete everything
                </button>
              </div>
            </div>
          </Card>
        </>
      )}
    </>
  );
}

function AppsCard({ lab }: { lab: LabReady }) {
  const apps = [lab.apps.web, lab.apps.api, lab.apps.saml, ...(lab.apps.scim ? [lab.apps.scim] : [])];
  return (
    <Card title="TrustBench apps in Entra" actions={<span className="text-xs text-slate-500">created {fmtDateTime(lab.createdAt)} by {lab.createdBy}</span>}>
      <table className="tbl">
        <thead>
          <tr>
            <th>App</th>
            <th>Application (client) ID</th>
            <th>Enterprise app (service principal)</th>
            <th>Portal</th>
          </tr>
        </thead>
        <tbody>
          {apps.map((app) => (
            <tr key={app.name}>
              <td>
                <div className="font-medium">{app.name}</div>
                {app.error && <div className="text-xs text-rose-700">{app.error}</div>}
              </td>
              <td>
                <span className="mono">{app.appId}</span> <CopyButton value={app.appId} />
              </td>
              <td className="mono">{app.servicePrincipalId ?? '-'}</td>
              <td className="whitespace-nowrap">
                {app.portal.registration && (
                  <a className="btn-ghost btn-sm" href={app.portal.registration} target="_blank" rel="noreferrer">
                    App registration ↗
                  </a>
                )}
                {app.portal.enterprise && (
                  <a className="btn-ghost btn-sm" href={app.portal.enterprise} target="_blank" rel="noreferrer">
                    Enterprise app ↗
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ------------------------------------------------------------------ users and roles

function RolesTab({ lab, onState, reload }: { lab: LabReady; onState: (s: LabState) => void; reload: () => void }) {
  return (
    <>
      <Alert tone="blue" title="Roles reach the app at sign-in">
        Assignments end up in the <code>roles</code> claim (OIDC) or the role attribute (SAML) the next time the user signs in. After a change, sign in again with <code>prompt=login</code> (OIDC) or <code>ForceAuthn</code> (SAML) on the <b>Test sign-in</b> tab. Changes can take a minute to reach sign-ins.
      </Alert>
      <div className="grid gap-4 xl:grid-cols-2">
        <AssignmentsCard app="web" info={lab.apps.web} onState={onState} reload={reload} />
        <AssignmentsCard app="saml" info={lab.apps.saml} onState={onState} reload={reload} />
      </div>
      <TestUsersCard users={lab.testUsers} />
    </>
  );
}

function AssignmentsCard({ app, info, onState, reload }: { app: 'web' | 'saml'; info: AppInfo; onState: (s: LabState) => void; reload: () => void }) {
  const a = useAction();
  const [kind, setKind] = useState<'users' | 'groups'>('users');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>();
  const [role, setRole] = useState('Lab.Viewer');
  const list = info.assignments ?? [];
  const mine = list.filter((x) => x.me).map((x) => x.role);
  const s = info.settings;
  const act = (fn: () => Promise<unknown>) => void a.run(async () => {
    await fn();
    reload();
  });
  return (
    <Card title={`${info.name}: who may sign in, with which role`}>
      <div className="space-y-3">
        {s && (
          <Toggle
            checked={!!s.assignmentRequired}
            onChange={(v) => void a.run(async () => onState(await api('/api/entra-admin/settings', { body: { app, key: 'assignmentRequired', value: v } })))}
            label="Assignment required"
            help="Enterprise app → Properties. On: only the users and groups below can sign in (others get AADSTS50105)."
          />
        )}
        <div>
          <div className="label">Your role</div>
          <div className="flex flex-wrap gap-1">
            {[...ROLES, null].map((r) => (
              <button key={r ?? 'none'} type="button" className={`btn-sm ${(r ? mine.includes(r) : mine.length === 0) ? 'btn-primary' : 'btn-secondary'}`} disabled={a.busy} onClick={() => act(() => api('/api/entra-admin/my-role', { body: { app, role: r } }))}>
                {r ?? 'No assignment'}
              </button>
            ))}
          </div>
        </div>
        <table className="tbl">
          <thead>
            <tr>
              <th>Assigned</th>
              <th>Type</th>
              <th>Role</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr>
                <td colSpan={4} className="text-slate-500">
                  Nobody is assigned.
                </td>
              </tr>
            )}
            {list.map((x) => (
              <tr key={x.id}>
                <td>
                  {x.principalDisplayName} {x.me && <Badge tone="indigo">you</Badge>}
                </td>
                <td className="text-xs">{x.principalType}</td>
                <td>
                  <Badge tone="violet">{x.role}</Badge>
                </td>
                <td className="text-right">
                  <button type="button" className="btn-ghost btn-sm" disabled={a.busy} onClick={() => act(() => api(`/api/entra-admin/assignments/${app}/${x.id}`, { method: 'DELETE' }))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="rounded-lg border border-slate-200 p-2">
          <div className="label">Add a user or group</div>
          <div className="flex flex-wrap gap-2">
            <select className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value as 'users' | 'groups')}>
              <option value="users">User</option>
              <option value="groups">Group</option>
            </select>
            <input className="input min-w-0 flex-1" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void a.run(async () => setResults(await api(`/api/entra-admin/search${qs({ kind, q })}`)))} />
            <select className="input w-auto" value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <button type="button" className="btn-secondary" disabled={a.busy || q.trim().length < 2} onClick={() => void a.run(async () => setResults(await api(`/api/entra-admin/search${qs({ kind, q })}`)))}>
              Search
            </button>
          </div>
          {results && (
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {results.length === 0 && <li className="py-1 text-slate-500">No match.</li>}
              {results.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-1">
                  <span>
                    {r.displayName} <span className="text-xs text-slate-500">{r.userPrincipalName ?? (r.securityEnabled ? 'security group' : 'group')}</span>
                  </span>
                  <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => act(async () => { await api('/api/entra-admin/assignments', { body: { app, principalId: r.id, role } }); setResults(undefined); setQ(''); })}>
                    Assign {role}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ErrorText error={a.error} />
      </div>
    </Card>
  );
}

function TestUsersCard({ users }: { users: TestUser[] }) {
  const [show, setShow] = useState(false);
  if (!users.length)
    return (
      <Card title="Test users">
        <p className="text-sm text-slate-600">No test users. Tick “Create test users” and run <b>Repair</b> on the Set up tab to create tb-admin, tb-editor and tb-viewer.</p>
      </Card>
    );
  return (
    <Card title="Test users" actions={<Toggle checked={show} onChange={setShow} label="Show passwords" />}>
      <table className="tbl">
        <thead>
          <tr>
            <th>User</th>
            <th>Role</th>
            <th>Password</th>
            <th>Sign in as this user</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>
                <div className="mono">{u.upn}</div>
                <a className="text-xs text-indigo-600 underline" href={u.portal} target="_blank" rel="noreferrer">
                  open in portal ↗
                </a>
              </td>
              <td>
                <Badge tone="violet">{u.role}</Badge>
              </td>
              <td className="whitespace-nowrap">
                <span className="mono">{show ? u.password : '••••••••••••'}</span> <CopyButton value={u.password} />
              </td>
              <td className="whitespace-nowrap">
                <a className="btn-secondary btn-sm" href={`/oidc/entra/login${qs({ prompt: 'login', login_hint: u.upn })}`}>
                  OIDC
                </a>{' '}
                <a className="btn-secondary btn-sm" href="/saml/entra-saml/login?forceAuthn=1">
                  SAML
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">These are lab-only accounts (companyName “TrustBench lab”). The passwords are kept in the lab database so you can come back to them; Reset everything deletes the users. Use a private window to keep your own Entra session apart.</p>
    </Card>
  );
}

// ------------------------------------------------------------------ settings and drills

const GROUP_CLAIMS = [
  ['None', 'No groups claim'],
  ['SecurityGroup', 'Security groups'],
  ['All', 'All groups (incl. distribution lists, directory roles)'],
  ['ApplicationGroup', 'Groups assigned to the application'],
  ['DirectoryRole', 'Directory roles'],
];
const OPTIONAL = ['email', 'login_hint', 'family_name', 'given_name', 'upn', 'ctry', 'tenant_ctry', 'xms_pl', 'auth_time', 'acct', 'sid', 'ipaddr'];

function SettingsTab({ lab, onState, reload }: { lab: LabReady; onState: (s: LabState) => void; reload: () => void }) {
  const a = useAction();
  const w = lab.apps.web.settings;
  const sm = lab.apps.saml.settings;
  const apiS = lab.apps.api.settings;
  const [claims, setClaims] = useState<string[]>(w?.optionalClaims ?? []);
  useEffect(() => setClaims(w?.optionalClaims ?? []), [w?.optionalClaims?.join(',')]);
  const set = (app: string, key: string, value: unknown) => void a.run(async () => onState(await api('/api/entra-admin/settings', { body: { app, key, value } })));
  const call = (path: string, body: unknown = {}) => void a.run(async () => {
    await api(path, { body });
    reload();
  });
  const [msg, setMsg] = useState<string>();
  return (
    <>
      <Alert tone="amber" title="Entra applies changes with a delay">
        A change is saved in Entra at once, but sign-ins can keep using the old setting for a minute or two (sometimes longer). Retry the test if it does not show up straight away.
      </Alert>
      {a.busy && (
        <div className="text-sm text-slate-600">
          <Spinner /> Calling Microsoft Graph…
        </div>
      )}
      <ErrorText error={a.error} />
      {msg && <Alert tone="green">{msg}</Alert>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="TrustBench - web (OIDC)">
          {!w ? (
            <ErrorText error={lab.apps.web.error ?? 'Settings not available'} />
          ) : (
            <div className="space-y-3">
              <Toggle checked={w.redirectUri} onChange={(v) => set('web', 'redirectUri', v)} label="Redirect URI registered" help="Authentication → Web → Redirect URIs. Off: AADSTS50011 at sign-in." />
              <Toggle checked={w.frontChannelLogout} onChange={(v) => set('web', 'frontChannelLogout', v)} label="Front-channel logout URL" help="Entra loads this URL in a hidden iframe when you sign out of another app." />
              <Toggle checked={w.publicClient} onChange={(v) => set('web', 'publicClient', v)} label="Allow public client flows" help="Needed for device code without a client secret." />
              <Toggle checked={w.enabled} onChange={(v) => set('web', 'enabled', v)} label="Enabled for users to sign in" help="Enterprise app → Properties. Off: AADSTS7000112." />
              <Field label="Groups claim" help="Token configuration → Add groups claim. Over 200 groups in a JWT → overage claim instead.">
                <select className="input" value={w.groupClaims} onChange={(e) => set('web', 'groupClaims', e.target.value)}>
                  {GROUP_CLAIMS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <div className="label">Optional ID token claims</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {OPTIONAL.map((c) => (
                    <label key={c} className="flex items-center gap-1 text-sm">
                      <input type="checkbox" className="accent-indigo-600" checked={claims.includes(c)} onChange={(e) => setClaims(e.target.checked ? [...claims, c] : claims.filter((x) => x !== c))} />
                      <span className="mono">{c}</span>
                    </label>
                  ))}
                </div>
                <button type="button" className="btn-secondary btn-sm mt-1" disabled={a.busy} onClick={() => set('web', 'optionalClaims', claims)}>
                  Save optional claims
                </button>
              </div>
              {apiS && (
                <Field label="API access token version (TrustBench - API)" help="Manifest requestedAccessTokenVersion. Changes the iss and aud of API tokens.">
                  <select className="input" value={apiS.tokenVersion} onChange={(e) => set('api', 'tokenVersion', Number(e.target.value))}>
                    <option value={2}>v2.0 - iss login.microsoftonline.com/&#123;tenant&#125;/v2.0, aud = client ID</option>
                    <option value={1}>v1.0 - iss sts.windows.net/&#123;tenant&#125;/, aud = api://…</option>
                  </select>
                </Field>
              )}
              <div className="rounded-lg border border-slate-200 p-2">
                <div className="label">Client credentials</div>
                <ul className="mb-2 space-y-0.5 text-sm">
                  {w.secrets.map((x: any) => (
                    <li key={x.keyId}>
                      Secret <span className="mono">{x.keyId.slice(0, 8)}</span> {x.displayName} · expires {new Date(x.endDateTime).toLocaleDateString()} {x.inUse && <Badge tone="green">used by TrustBench</Badge>}
                    </li>
                  ))}
                  {w.secrets.length === 0 && <li className="text-amber-700">No client secret on the app.</li>}
                  <li>Certificate {w.certificateUploaded ? <Badge tone="green">uploaded</Badge> : <Badge tone="amber">not uploaded</Badge>}</li>
                </ul>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => { const r = await api('/api/entra-admin/secret/rotate', { body: { app: 'web' } }); setMsg(`New secret ${r.keyId.slice(0, 8)}… is in use; the old ones were removed.`); reload(); })}>
                    Rotate secret
                  </button>
                  <Toggle checked={w.clientAuth === 'private_key_jwt'} onChange={(v) => call('/api/entra-admin/certificate', { on: v })} label="Sign in with the certificate (private_key_jwt)" help="TrustBench sends a signed client_assertion instead of the secret." />
                </div>
              </div>
            </div>
          )}
        </Card>

        <Card title="TrustBench - SAML">
          {!sm ? (
            <ErrorText error={lab.apps.saml.error ?? 'Settings not available'} />
          ) : (
            <div className="space-y-3">
              <KV
                rows={[
                  ['Identifier', <span className="flex flex-wrap items-center gap-1"><span className="mono">{sm.identifier}</span> {sm.identifierCorrect ? <Badge tone="green">matches TrustBench</Badge> : <Badge tone="red">wrong</Badge>}</span>],
                  ['Reply URL', <span className="flex flex-wrap items-center gap-1"><span className="mono">{sm.replyUrl}</span> {sm.replyCorrect ? <Badge tone="green">matches</Badge> : <Badge tone="red">wrong</Badge>}</span>],
                  ['Signing certificate', <span><span className="mono">{sm.signingThumbprint ?? '-'}</span> ({sm.signingCerts} on the app)</span>],
                ]}
              />
              <Toggle checked={sm.tokenEncryption} onChange={(v) => set('saml', 'tokenEncryption', v)} label="Token encryption" help="Entra encrypts the assertion with TrustBench's encryption certificate (EncryptedAssertion). Watch the SAML inspector." />
              <Toggle checked={sm.assignmentRequired} onChange={(v) => set('saml', 'assignmentRequired', v)} label="Assignment required" />
              <Toggle checked={sm.enabled} onChange={(v) => set('saml', 'enabled', v)} label="Enabled for users to sign in" />
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => { const r = await api('/api/entra-admin/saml-signing/rollover', { body: {} }); setMsg(`New signing certificate ${r.thumbprint} is active${r.metadataImported ? ' and the metadata was re-imported' : ' - re-import the metadata on Connections'}.`); reload(); })}>
                  Roll over the signing certificate
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>
      <DrillsCard drills={lab.drills} onState={onState} />
    </>
  );
}

function DrillsCard({ drills, onState }: { drills: Drill[]; onState: (s: LabState) => void }) {
  const a = useAction();
  return (
    <Card
      title="Break-it drills in Entra"
      actions={
        <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => onState(await api('/api/entra-admin/drills-fix-all', { body: {} })))}>
          Fix all
        </button>
      }
    >
      <p className="mb-2 text-sm text-slate-600">Each drill makes a real, reversible change in Entra. Break it, try the sign-in, read the error in the trace and the Entra page, then Fix.</p>
      <ErrorText error={a.error} />
      <table className="tbl">
        <thead>
          <tr>
            <th>Drill</th>
            <th>Expect</th>
            <th>State</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {drills.map((d) => (
            <tr key={d.id}>
              <td>
                <div className="font-medium">
                  <Badge tone={d.app === 'saml' ? 'violet' : 'indigo'}>{d.app === 'saml' ? 'SAML' : 'OIDC'}</Badge> {d.label}
                </div>
                <div className="text-xs text-slate-500">{d.explain}</div>
              </td>
              <td className="mono whitespace-nowrap">{d.expect}</td>
              <td>{d.broken ? <Badge tone="red">broken</Badge> : <Badge tone="green">healthy</Badge>}</td>
              <td className="whitespace-nowrap text-right">
                <button type="button" className={d.broken ? 'btn-primary btn-sm' : 'btn-danger btn-sm'} disabled={a.busy} onClick={() => void a.run(async () => onState(await api(`/api/entra-admin/drills/${d.id}`, { body: { broken: !d.broken } })))}>
                  {d.broken ? 'Fix' : 'Break'}
                </button>{' '}
                <a className="btn-secondary btn-sm" href={d.test}>
                  Try it
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ------------------------------------------------------------------ test sign-in

function TestTab({ lab }: { lab: LabReady }) {
  const viewer = lab.testUsers.find((u) => u.key === 'viewer');
  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card title="OpenID Connect (TrustBench - web)">
        <div className="flex flex-wrap gap-2">
          <a className="btn-primary" href="/oidc/entra/login">
            Sign in
          </a>
          <a className="btn-secondary" href="/oidc/entra/login?prompt=login">
            prompt=login
          </a>
          {viewer && (
            <a className="btn-secondary" href={`/oidc/entra/login${qs({ prompt: 'login', login_hint: viewer.upn })}`}>
              as tb-viewer
            </a>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <a className="btn-ghost btn-sm" href="/oidc/entra/logout?mode=local">
            Local logout
          </a>
          <a className="btn-ghost btn-sm" href="/oidc/entra/logout?mode=idp">
            RP-initiated logout (Entra)
          </a>
        </div>
        <p className="mt-3 text-sm">
          Then check <Link className="text-indigo-600 underline" to="/test/oidc?conn=entra">the tokens</Link> and <Link className="text-indigo-600 underline" to="/rbac">who may open which area</Link>.
        </p>
      </Card>
      <Card title="SAML 2.0 (TrustBench - SAML)">
        <div className="flex flex-wrap gap-2">
          <a className="btn-primary" href="/saml/entra-saml/login">
            SP-initiated
          </a>
          <a className="btn-secondary" href="/saml/entra-saml/login?forceAuthn=1">
            ForceAuthn
          </a>
          {lab.apps.saml.portal.myApps && (
            <a className="btn-secondary" href={lab.apps.saml.portal.myApps}>
              IdP-initiated (My Apps)
            </a>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <a className="btn-ghost btn-sm" href="/saml/entra-saml/logout?mode=local">
            Local logout
          </a>
          <a className="btn-ghost btn-sm" href="/saml/entra-saml/logout?mode=idp">
            Single logout (Entra)
          </a>
        </div>
        <p className="mt-3 text-xs text-slate-500">IdP-initiated SSO is rejected until you turn on “Allow IdP-initiated SSO” on the entra-saml connection (a deliberate trade-off).</p>
        <p className="mt-2 text-sm">
          Inspect the assertion on <Link className="text-indigo-600 underline" to="/test/saml?conn=entra-saml">the SAML page</Link>.
        </p>
      </Card>
      <Card title="OAuth 2.0 (TrustBench - API)">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Client credentials → app role <code>Lab.Read.All</code> in the token</li>
          <li>Device code (public client flows)</li>
          <li>On-behalf-of: the API calls Graph as you</li>
        </ul>
        <Link className="btn-primary mt-3" to="/test/oauth2?conn=entra">
          Open OAuth 2.0 flows
        </Link>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ SCIM

function ScimTab({ lab }: { lab: LabReady }) {
  const s = useApi<any>(lab.apps.scim ? '/api/entra-admin/scim' : null);
  const a = useAction();
  if (!lab.apps.scim)
    return (
      <Card title="SCIM provisioning">
        <div className="space-y-2 text-sm text-slate-600">
          <p>Not configured. Entra needs a public HTTPS URL to reach TrustBench's SCIM endpoint:</p>
          <pre className="pre">docker compose --profile tunnel up -d</pre>
          <p>Then run <b>Repair</b> on the Set up tab with “Configure SCIM provisioning” ticked.</p>
        </div>
      </Card>
    );
  const act = (x: string) => void a.run(async () => s.setData(await api(`/api/entra-admin/scim/${x}`, { body: {} })));
  return (
    <Card title="SCIM provisioning (TrustBench - SCIM)" actions={lab.apps.scim.portal.enterprise && <a className="btn-ghost btn-sm" href={lab.apps.scim.portal.enterprise} target="_blank" rel="noreferrer">Enterprise app ↗</a>}>
      <ErrorText error={s.error ?? a.error} />
      {s.data && (
        <KV
          rows={[
            ['Job status', <Badge tone={s.data.status === 'Active' ? 'green' : s.data.status === 'Quarantine' ? 'red' : 'amber'}>{s.data.status ?? 'unknown'}</Badge>],
            ['Last run', s.data.lastExecution ? `${s.data.lastExecution.state} at ${fmtDateTime(s.data.lastExecution.timeEnded ?? s.data.lastExecution.timeBegan)}` : 'not yet'],
            ['Quarantine', s.data.quarantine ? `${s.data.quarantine.reason}` : 'no'],
          ]}
        />
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {['start', 'pause', 'restart', 'sync-secrets'].map((x) => (
          <button key={x} type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => act(x)}>
            {x === 'sync-secrets' ? 'Re-send tunnel URL and token' : x[0]!.toUpperCase() + x.slice(1)}
          </button>
        ))}
        <button type="button" className="btn-ghost btn-sm" onClick={() => void s.reload()}>
          Refresh
        </button>
      </div>
      <p className="mt-3 text-sm">
        Watch requests arrive on <Link className="text-indigo-600 underline" to="/scim-lab">SCIM provisioning</Link>. Entra runs a cycle about every 40 minutes; use “Provision on demand” in the portal for a single user.
      </p>
    </Card>
  );
}

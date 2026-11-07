import { useEffect, useRef, useState } from 'react';
import { api, apiRaw, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, ErrorText, Field, KV, PageHeader, RoleChips, Spinner, Toggle } from '../components/ui.tsx';
import { KrbExplanation, TracePanel } from '../components/trace.tsx';

type Info = {
  realm: string;
  kdc: string;
  servicePrincipal: string;
  serviceUrl: string;
  aliasUrl: string;
  users: Array<{ principal: string; password: string; roles: string[] }>;
  lastIdentity: { principal: string; roles: string[]; at: string } | null;
  status: { reachable: boolean; running?: boolean; database?: boolean; keytab?: boolean };
};
type Run = { command: string; exitCode: number; stdout: string; stderr: string; durationMs?: number; explanations?: Array<{ code: string; title: string; cause: string; fix: string }>; error?: string };

const HOSTS = ['krb-app.lab.local', 'krb-app-alias.lab.local'];
const PATHS = ['/whoami', '/viewer', '/editor', '/admin', '/'];

export function KerberosLab() {
  const info = useApi<Info>('/api/kerberos/info');
  const [runs, setRuns] = useState<Array<Run & { at: string }>>([]);
  const a = useAction();
  const principals = useApi<{ principals: Array<{ name: string; kvno: number | null; attributes: string; builtin: boolean }> }>('/api/kerberos/principals');
  const keytab = useApi<{ command: string; output: string }>('/api/kerberos/keytab');

  const run = (body: Record<string, unknown>) =>
    a.run(async () => {
      const r = await apiRaw<Run>('/api/kerberos/run', { body });
      const res: Run = r.ok ? r.body : { command: `${String(body.action)} (rejected)`, exitCode: -1, stdout: '', stderr: (r.body as any)?.error ?? `HTTP ${r.status}`, explanations: [] };
      setRuns((cur) => [{ ...res, at: new Date().toLocaleTimeString() }, ...cur].slice(0, 20));
      void info.reload();
    });
  const kdcAction = (path: string, body: Record<string, unknown> = {}) =>
    a.run(async () => {
      const r = await api<{ command?: string; output?: string; message?: string }>(`/api/kerberos/${path}`, { body });
      setRuns((cur) => [{ command: r.command ?? path, exitCode: 0, stdout: r.output ?? r.message ?? '', stderr: '', at: new Date().toLocaleTimeString() }, ...cur]);
      void principals.reload();
      void keytab.reload();
    });

  const d = info.data;
  return (
    <div>
      <PageHeader
        title="Kerberos / SPNEGO lab"
        subtitle="A complete, offline Kerberos realm: an MIT KDC, a workstation container, and a web service that accepts HTTP Negotiate. Get a TGT, request a service ticket, authenticate to the web app - then break it."
        actions={
          <button type="button" className="btn-secondary" disabled={a.busy} onClick={() => { if (confirm('Re-create the LAB.LOCAL realm from the seed? Principals you added are removed.')) void kdcAction('reset'); }}>
            Reset realm
          </button>
        }
      />
      {info.error && <Alert tone="red">{info.error}</Alert>}
      {d && !d.status.reachable && (
        <div className="mb-4">
          <Alert tone="red" title="The KDC is not reachable">
            Check the containers: <code>docker compose ps kdc krb-app krb-client</code>
          </Alert>
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <FlowDiagram />
          <Card title="Workstation actions (krb-client, as a domain user would)">
            <ActionPanel info={d} busy={a.busy} onRun={run} />
            <ErrorText error={a.error} />
          </Card>
          <Card title="Terminal" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => setRuns([])}>Clear</button>}>
            {runs.length === 0 ? (
              <p className="muted">Output of each command appears here. Start with kinit.</p>
            ) : (
              <div className="space-y-3">
                {runs.map((r, i) => (
                  <div key={i}>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{r.at}</span>
                      <Badge tone={r.exitCode === 0 && !/HTTP\/1\.1 (401|403)/.test(r.stderr) ? 'green' : 'red'}>exit {r.exitCode}</Badge>
                    </div>
                    <pre className="pre max-h-80">
                      <span className="text-emerald-300">workstation$ </span>
                      {r.command}
                      {'\n'}
                      {r.stdout}
                      {r.stderr && <span className="text-amber-200">{r.stderr}</span>}
                    </pre>
                    {r.explanations?.map((e) => (
                      <div key={e.code} className="mt-1">
                        <KrbExplanation entry={e} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </Card>
          <KdcLog />
        </div>
        <div className="space-y-4">
          <Card title="Realm">
            {d && (
              <KV
                rows={[
                  ['Realm', <span className="mono">{d.realm}</span>],
                  ['KDC', <span className="mono">{d.kdc}</span>],
                  ['Service SPN', <span className="mono">{d.servicePrincipal}</span>],
                  ['Service URL', <span className="mono">{d.serviceUrl}</span>],
                  ['KDC running', d.status.running ? <Badge tone="green">yes</Badge> : <Badge tone="red">no</Badge>],
                  ['Keytab', d.status.keytab ? <Badge tone="green">exported</Badge> : <Badge tone="red">missing</Badge>],
                ]}
              />
            )}
          </Card>
          <Card title="Test users">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Principal</th>
                  <th>Password</th>
                  <th>Roles</th>
                </tr>
              </thead>
              <tbody>
                {d?.users.map((u) => (
                  <tr key={u.principal}>
                    <td className="mono">{u.principal}</td>
                    <td className="mono">{u.password}</td>
                    <td>
                      <RoleChips roles={u.roles} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">Lab-only passwords from .env. Roles come from the Kerberos role map on the RBAC page.</p>
            {d?.lastIdentity && (
              <div className="mt-3 text-sm">
                Last SPNEGO login: <span className="mono">{d.lastIdentity.principal}</span> at {new Date(d.lastIdentity.at).toLocaleTimeString()}
              </div>
            )}
          </Card>
          <Card title="Break-it drills">
            <ol className="list-decimal space-y-3 pl-5 text-sm text-slate-700">
              <li>
                <b>No ticket:</b> kdestroy, then curl /whoami → <code>401</code>, curl has nothing to send.
              </li>
              <li>
                <b>Wrong SPN:</b> curl <code>krb-app-alias.lab.local</code>. The client asks for <code>HTTP/krb-app-alias.lab.local</code>, which does not exist → <i>Server not found in Kerberos database</i>. Real-world cause: a CNAME / alias without an SPN.
              </li>
              <li>
                <b>Stale keytab:</b>{' '}
                <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void kdcAction('rotate-service-key')}>
                  Rotate service key
                </button>{' '}
                then kvno + curl → the app cannot decrypt the ticket (kvno mismatch). Fix:{' '}
                <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void kdcAction('export-keytab')}>
                  Re-export keytab
                </button>{' '}
                then kdestroy + kinit again.
              </li>
              <li>
                <b>Clock skew:</b> kinit with skew = 10 minutes → <i>Clock skew too great</i> (default max 5 min).
              </li>
            </ol>
          </Card>
          <PrincipalsCard data={principals.data?.principals ?? []} reload={() => void principals.reload()} />
          <Card title="Service keytab" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void keytab.reload()}>Refresh</button>}>
            <pre className="pre max-h-60">
              <span className="text-emerald-300">kdc# </span>
              {keytab.data?.command}
              {'\n'}
              {keytab.data?.output ?? keytab.error}
            </pre>
          </Card>
        </div>
      </div>
      <div className="mt-4">
        <TracePanel protocol="kerberos" />
      </div>
    </div>
  );
}

function ActionPanel({ info, busy, onRun }: { info?: Info; busy: boolean; onRun: (b: Record<string, unknown>) => void }) {
  const [principal, setPrincipal] = useState('');
  const [password, setPassword] = useState('');
  const [skew, setSkew] = useState(0);
  const [trace, setTrace] = useState(false);
  const [spn, setSpn] = useState('HTTP/krb-app.lab.local');
  const [host, setHost] = useState(HOSTS[0]!);
  const [path, setPath] = useState('/whoami');
  const [negotiate, setNegotiate] = useState(true);
  useEffect(() => {
    if (!principal && info?.users[0]) {
      setPrincipal(info.users[0].principal);
      setPassword(info.users[0].password);
    }
  }, [info, principal]);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Principal">
          <select
            className="input"
            value={principal}
            onChange={(e) => {
              setPrincipal(e.target.value);
              const u = info?.users.find((x) => x.principal === e.target.value);
              if (u) setPassword(u.password);
            }}
          >
            {info?.users.map((u) => (
              <option key={u.principal}>{u.principal}</option>
            ))}
          </select>
        </Field>
        <Field label="Password">
          <input className="input mono" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Clock skew (minutes)" help="Shifts only this command's clock (libfaketime)">
          <input className="input" type="number" min={-120} max={120} value={skew} onChange={(e) => setSkew(Number(e.target.value))} />
        </Field>
        <div className="pt-5">
          <Toggle checked={trace} onChange={setTrace} label="KRB5_TRACE" help="Verbose library trace" />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => onRun({ action: 'kinit', principal, password, skewMinutes: skew, trace })}>
          1 · kinit (get TGT)
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onRun({ action: 'klist' })}>
          klist
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onRun({ action: 'kdestroy' })}>
          kdestroy
        </button>
        {busy && <Spinner />}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Service principal">
          <input className="input mono w-72" value={spn} onChange={(e) => setSpn(e.target.value)} />
        </Field>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onRun({ action: 'kvno', spn, trace })}>
          2 · kvno (get service ticket)
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Host">
          <select className="input" value={host} onChange={(e) => setHost(e.target.value)}>
            {HOSTS.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </Field>
        <Field label="Path">
          <select className="input" value={path} onChange={(e) => setPath(e.target.value)}>
            {PATHS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <div className="pb-1.5">
          <Toggle checked={negotiate} onChange={setNegotiate} label="--negotiate" />
        </div>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => onRun({ action: 'curl', host, path, negotiate, skewMinutes: skew, trace })}>
          3 · curl (SPNEGO)
        </button>
      </div>
    </div>
  );
}

function FlowDiagram() {
  const steps = [
    ['AS-REQ / AS-REP', 'kinit: the client proves it knows the password (pre-auth) and receives a TGT for krbtgt/LAB.LOCAL.'],
    ['TGS-REQ / TGS-REP', 'The client presents the TGT and asks for a ticket for HTTP/krb-app.lab.local (the SPN is built from the host name).'],
    ['HTTP 401 Negotiate', 'The web app answers WWW-Authenticate: Negotiate.'],
    ['Authorization: Negotiate <token>', 'curl sends a SPNEGO token wrapping the AP-REQ (service ticket + authenticator).'],
    ['Decrypt with keytab', 'The app decrypts the ticket with its key from the keytab (kvno must match), learns the principal, applies RBAC.'],
  ];
  return (
    <Card title="What happens">
      <ol className="grid gap-2 md:grid-cols-5">
        {steps.map(([t, d], i) => (
          <li key={t} className="rounded-lg border border-amber-200 bg-amber-50 p-2">
            <div className="text-xs font-bold text-amber-700">Step {i + 1}</div>
            <div className="mono font-semibold text-slate-900">{t}</div>
            <div className="mt-1 text-xs text-slate-600">{d}</div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function KdcLog() {
  const [lines, setLines] = useState<Array<{ seq: number; line: string; ts?: string }>>([]);
  const since = useRef(0);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api<{ lines: Array<{ seq: number; line: string; ts?: string }> }>(`/api/kerberos/kdc-log?since=${since.current}`);
        if (r.lines?.length) {
          since.current = r.lines[r.lines.length - 1]!.seq;
          setLines((cur) => [...cur, ...r.lines].slice(-300));
        }
      } catch {
        /* KDC down */
      }
      if (!stop) setTimeout(tick, 2000);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, []);
  return (
    <Card title="KDC log (krb5kdc)">
      <pre className="pre max-h-72">
        {lines.length ? lines.map((l) => `${l.line}\n`).join('') : 'Waiting for KDC activity…'}
      </pre>
      <p className="mt-2 text-xs text-slate-500">
        Look for AS_REQ / TGS_REQ lines, <code>ISSUE</code>, <code>PREAUTH_FAILED</code>, <code>UNKNOWN_SERVER</code> and <code>CLOCK_SKEW</code>.
      </p>
    </Card>
  );
}

function PrincipalsCard({ data, reload }: { data: Array<{ name: string; kvno: number | null; attributes: string; builtin: boolean }>; reload: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const a = useAction();
  return (
    <Card title="Principals (kadmin)" actions={<button type="button" className="btn-ghost btn-sm" onClick={reload}>Refresh</button>}>
      <table className="tbl">
        <thead>
          <tr>
            <th>Name</th>
            <th>kvno</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.map((p) => (
            <tr key={p.name} className={p.builtin ? 'text-slate-400' : ''}>
              <td className="mono">{p.name}</td>
              <td>{p.kvno ?? '-'}</td>
              <td className="text-right">
                {!p.builtin && !p.name.startsWith('HTTP/') && (
                  <button type="button" className="btn-ghost btn-sm text-rose-600" onClick={() => void a.run(async () => { await api(`/api/kerberos/principals?name=${encodeURIComponent(p.name)}`, { method: 'DELETE' }); reload(); })}>
                    delete
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 grid grid-cols-[1fr_1fr_auto] gap-2">
        <input className="input mono" value={name} onChange={(e) => setName(e.target.value)} placeholder="dave" />
        <input className="input mono" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="password" />
        <button type="button" className="btn-secondary btn-sm" disabled={a.busy || !name || !password} onClick={() => void a.run(async () => { await api('/api/kerberos/principals', { body: { name, password } }); setName(''); setPassword(''); reload(); })}>
          addprinc
        </button>
      </div>
      <p className="mt-1 text-xs text-slate-500">New users have no roles until you map them on the RBAC page.</p>
      <ErrorText error={a.error} />
    </Card>
  );
}

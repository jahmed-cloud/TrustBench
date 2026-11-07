// Role model designer + joiner / mover / leaver scenarios.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, qs, useAction, useApi, type Check, type Decision, type Policy } from '../api.ts';
import { Alert, Badge, Card, CheckList, CopyButton, Empty, ErrorText, Field, Json, PageHeader, PROTOCOL_TONE, Spinner, Tabs, Toggle } from '../components/ui.tsx';
import { TracePanel } from '../components/trace.tsx';

type RoleDef = { value: string; displayName: string; description: string };
type Rule = { department: string; group: string; roles: string[] };
type Model = { roles: RoleDef[]; rules: Rule[] };
type ModelResp = { model: Model; defaults: Model; policy: Policy; entraGroups: Record<string, string>; targets: { keycloak: boolean; entra: { signedIn: boolean; setUp: boolean } } };
type ApplyResult = { target: string; status: 'done' | 'warning' | 'skipped' | 'failed'; detail: string };
type Carrier = { protocol: string; idp: string; where: string; sample: unknown; note: string };
type Preview = { department: string; group: string; roles: string[]; carriers: Carrier[]; decisions: Decision[] };
type Stage = 'none' | 'joined' | 'moved' | 'left' | 'rehired';
type JmlResp = {
  state: { target: 'keycloak' | 'entra'; stage: Stage; department?: string; username: string; displayName: string; password?: string; kerberos: string; history: Array<{ at: string; step: string; summary: string }> };
  checks: Check[];
  facts: { nextToken?: { roles: string[]; groups: string[] }; decisions?: Decision[]; labSessions?: Array<{ sid: string; key: string; roles: string[]; signedInAt: string }>; roleSources?: Array<{ role: string; source: string }>; groupNames?: string[]; directory?: any };
  steps: Array<{ id: string; label: string; needs: Stage[] }>;
  log?: string[];
};

export function Lifecycle() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as 'model' | 'jml') || 'model';
  return (
    <div>
      <PageHeader
        title="Roles & identity lifecycle"
        subtitle="Design the role model once - roles, the resources they open, and the birthright group each department gets - and see how OIDC, SAML, SCIM and Kerberos carry it. Then run a joiner, mover and leaver through Keycloak or Entra ID and watch access change on every protocol."
      />
      <Tabs
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { id: 'model', label: 'Role model' },
          { id: 'jml', label: 'Joiner / mover / leaver' },
        ]}
      />
      {tab === 'model' ? <RoleModelTab /> : <JmlTab />}
      <div className="mt-4">
        <TracePanel protocol={['lifecycle', 'entra-admin', 'scim', 'rbac']} title="Lifecycle events (live)" limit={40} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ role model

function RoleModelTab() {
  const m = useApi<ModelResp>('/api/lifecycle/model');
  const [model, setModel] = useState<Model>();
  const [matrix, setMatrix] = useState<Record<string, string[]>>({});
  const [toKc, setToKc] = useState(true);
  const [toEntra, setToEntra] = useState(false);
  const [results, setResults] = useState<ApplyResult[]>();
  const a = useAction();
  useEffect(() => {
    if (!m.data) return;
    setModel(m.data.model);
    setMatrix(Object.fromEntries(m.data.policy.resources.map((r) => [r.id, r.anyOf])));
    setToKc(m.data.targets.keycloak);
    setToEntra(m.data.targets.entra.signedIn && m.data.targets.entra.setUp);
  }, [m.data]);
  if (m.error) return <ErrorText error={m.error} />;
  if (!m.data || !model) return <Spinner />;
  const roleValues = model.roles.map((r) => r.value);
  const setRole = (i: number, patch: Partial<RoleDef>) => setModel({ ...model, roles: model.roles.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const setRule = (i: number, patch: Partial<Rule>) => setModel({ ...model, rules: model.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));
  const entraOk = m.data.targets.entra.signedIn && m.data.targets.entra.setUp;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="1 · Roles" actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setModel({ ...model, roles: [...model.roles, { value: 'Lab.Auditor', displayName: 'Lab Auditor', description: 'Reads audit data.' }] })}>Add role</button>}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Value (in tokens)</th>
                <th>Display name</th>
                <th>Description</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {model.roles.map((r, i) => (
                <tr key={i}>
                  <td>
                    <input className="input mono" value={r.value} onChange={(e) => setRole(i, { value: e.target.value })} />
                  </td>
                  <td>
                    <input className="input" value={r.displayName} onChange={(e) => setRole(i, { displayName: e.target.value })} />
                  </td>
                  <td>
                    <input className="input" value={r.description} onChange={(e) => setRole(i, { description: e.target.value })} />
                  </td>
                  <td>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => setModel({ ...model, roles: model.roles.filter((_, j) => j !== i), rules: model.rules.map((x) => ({ ...x, roles: x.roles.filter((v) => v !== r.value) })) })}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">Entra: each role becomes an app role on TrustBench - web and TrustBench - SAML. Keycloak: a realm role. Removing a role here does not delete it in the IdP.</p>
        </Card>

        <Card title="2 · Which resource each role opens">
          <table className="tbl">
            <thead>
              <tr>
                <th>Resource</th>
                {roleValues.map((v) => (
                  <th key={v} className="mono">
                    {v}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.data.policy.resources.map((res) => (
                <tr key={res.id}>
                  <td>
                    <div className="font-medium">{res.name}</div>
                    <div className="text-xs text-slate-500">/protected/{res.id}</div>
                  </td>
                  {roleValues.map((v) => (
                    <td key={v}>
                      <input type="checkbox" className="accent-indigo-600" checked={(matrix[res.id] ?? []).includes(v)} onChange={(e) => setMatrix({ ...matrix, [res.id]: toggle(matrix[res.id] ?? [], v, e.target.checked) })} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">
            TrustBench enforces this matrix on every protocol. See each decision explained on <Link className="text-indigo-600 underline" to="/rbac">Role-based access</Link>.
          </p>
        </Card>
      </div>

      <Card title="3 · Birthright rules: department → group → roles" actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setModel({ ...model, rules: [...model.rules, { department: 'Finance', group: 'lab-finance', roles: [] }] })}>Add rule</button>}>
        <table className="tbl">
          <thead>
            <tr>
              <th>Department</th>
              <th>Group</th>
              <th>Roles the group grants</th>
              <th>Entra group</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {model.rules.map((r, i) => (
              <tr key={i}>
                <td>
                  <input className="input" value={r.department} onChange={(e) => setRule(i, { department: e.target.value })} />
                </td>
                <td>
                  <input className="input mono" value={r.group} onChange={(e) => setRule(i, { group: e.target.value })} />
                </td>
                <td>
                  <div className="flex flex-wrap gap-x-3">
                    {roleValues.map((v) => (
                      <label key={v} className="flex items-center gap-1 text-sm">
                        <input type="checkbox" className="accent-indigo-600" checked={r.roles.includes(v)} onChange={(e) => setRule(i, { roles: toggle(r.roles, v, e.target.checked) })} />
                        <span className="mono">{v}</span>
                      </label>
                    ))}
                  </div>
                </td>
                <td className="mono text-xs">{m.data!.entraGroups[r.group] ?? <span className="text-slate-400">not created</span>}</td>
                <td>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setModel({ ...model, rules: model.rules.filter((_, j) => j !== i) })}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">
          A joiner lands in their department's group and gets its roles; a mover changes group; a leaver loses all of them. In Entra, assigning a <i>group</i> to an app role needs Entra ID P1 - without it TrustBench assigns users directly.
        </p>
      </Card>

      <Card title="4 · Apply">
        <div className="flex flex-wrap items-start gap-6">
          <Toggle checked label="TrustBench RBAC policy" help="Resource matrix and group → role map (always)." onChange={() => undefined} />
          <Toggle checked={toKc && m.data.targets.keycloak} onChange={setToKc} label="Keycloak (offline)" help={m.data.targets.keycloak ? 'Realm roles, groups and group → role mappings in realm trustbench.' : 'Not running: docker compose --profile test up -d'} />
          <Toggle checked={toEntra && entraOk} onChange={setToEntra} label="Entra ID" help={entraOk ? 'App roles on the web and SAML apps, tb- security groups, group → app role assignments.' : 'Connect an admin and set up the apps on the Entra ID admin page first.'} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-primary"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                const r = await api<{ results: ApplyResult[] }>('/api/lifecycle/model/apply', { body: { model, resources: matrix, keycloak: toKc && m.data!.targets.keycloak, entra: toEntra && entraOk } });
                setResults(r.results);
                void m.reload();
              })
            }
          >
            {a.busy && <Spinner />} Save and apply
          </button>
          <button type="button" className="btn-ghost" disabled={a.busy} onClick={() => setModel(m.data!.defaults)}>
            Back to the default model
          </button>
        </div>
        <ErrorText error={a.error} />
        {results && (
          <CheckList checks={results.map((x, i) => ({ id: String(i), label: x.target, status: x.status === 'done' ? 'pass' : x.status === 'failed' ? 'fail' : x.status === 'warning' ? 'warn' : 'info', detail: x.detail }))} />
        )}
      </Card>

      <PreviewCard departments={model.rules.map((r) => r.department)} />
    </div>
  );
}

function PreviewCard({ departments }: { departments: string[] }) {
  const [dept, setDept] = useState(departments[0] ?? '');
  const p = useApi<Preview>(dept ? `/api/lifecycle/preview${qs({ department: dept })}` : null);
  return (
    <Card
      title="How each protocol carries the role"
      actions={
        <select className="input w-auto" value={dept} onChange={(e) => setDept(e.target.value)}>
          {departments.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
      }
    >
      <p className="mb-3 text-sm text-slate-600">Preview for a user in {dept} (uses the saved model - apply first after editing).</p>
      <ErrorText error={p.error} />
      {p.data && (
        <>
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
            {p.data.carriers.map((c, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-3">
                <div className="mb-1 flex items-center gap-2">
                  <Badge tone={PROTOCOL_TONE[c.protocol] ?? 'slate'}>{c.protocol.toUpperCase()}</Badge>
                  <span className="text-sm font-medium">{c.idp}</span>
                  <span className="text-xs text-slate-500">{c.where}</span>
                </div>
                <Json value={c.sample} maxHeight="max-h-48" />
                <p className="mt-1 text-xs text-slate-500">{c.note}</p>
              </div>
            ))}
          </div>
          <DecisionTable decisions={p.data.decisions} />
        </>
      )}
    </Card>
  );
}

function DecisionTable({ decisions }: { decisions: Decision[] }) {
  return (
    <table className="tbl mt-3">
      <thead>
        <tr>
          <th>Resource</th>
          <th>Decision</th>
          <th>Why</th>
        </tr>
      </thead>
      <tbody>
        {decisions.map((d) => (
          <tr key={d.resource}>
            <td>{d.resourceName}</td>
            <td>{d.allowed ? <Badge tone="green">allow</Badge> : <Badge tone="red">deny</Badge>}</td>
            <td className="text-xs text-slate-600">{d.reason}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ------------------------------------------------------------------ joiner / mover / leaver

const STAGE_TONE: Record<Stage, 'slate' | 'green' | 'blue' | 'red' | 'violet'> = { none: 'slate', joined: 'green', moved: 'blue', left: 'red', rehired: 'violet' };

function JmlTab() {
  const model = useApi<ModelResp>('/api/lifecycle/model');
  const [target, setTarget] = useState<'keycloak' | 'entra'>('keycloak');
  const j = useApi<JmlResp>(`/api/lifecycle/jml/${target}`);
  const [dept, setDept] = useState('');
  const [log, setLog] = useState<string[]>();
  const a = useAction();
  const depts = (model.data?.model.rules ?? []).map((r) => r.department);
  const s = j.data?.state;
  useEffect(() => {
    if (!depts.length) return;
    if (!dept || (s?.department && dept === s.department && s.stage !== 'left')) setDept(depts.find((d) => d !== s?.department) ?? depts[0]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depts.join(','), s?.department, s?.stage]);

  const run = (step: string) =>
    void a.run(async () => {
      const r = await api<JmlResp>(`/api/lifecycle/jml/${target}/${step}`, { body: { department: dept } });
      setLog(r.log);
      j.setData(r);
    });
  const can = (id: string) => !!s && !!j.data?.steps.find((x) => x.id === id)?.needs.includes(s.stage);
  const entraOk = !!model.data?.targets.entra.signedIn && !!model.data?.targets.entra.setUp;
  const signInUrl = s ? (target === 'keycloak' ? `/oidc/keycloak/login${qs({ prompt: 'login', login_hint: s.username })}` : `/oidc/entra/login${qs({ prompt: 'login', login_hint: s.username })}`) : '';

  return (
    <div className="space-y-4">
      <Card title="Who and where">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex gap-1">
            {(['keycloak', 'entra'] as const).map((t) => (
              <button key={t} type="button" className={target === t ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => { setTarget(t); setLog(undefined); }}>
                {t === 'keycloak' ? 'Keycloak (offline)' : 'Entra ID'}
              </button>
            ))}
          </div>
          {target === 'keycloak' && model.data && !model.data.targets.keycloak && <Alert tone="amber">Keycloak is not running: docker compose --profile test up -d</Alert>}
          {target === 'entra' && model.data && !entraOk && (
            <Alert tone="amber">
              Connect an admin and set up the apps on the <Link className="underline" to="/entra">Entra ID admin</Link> page first.
            </Alert>
          )}
        </div>
        {s && (
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div>
              <div className="label">Person</div>
              <div className="font-medium">{s.displayName}</div>
              <div className="mono">{s.username || '(created at joiner)'}</div>
            </div>
            <div>
              <div className="label">Stage</div>
              <Badge tone={STAGE_TONE[s.stage]}>{s.stage === 'none' ? 'not hired yet' : s.stage}</Badge> {s.department && <span className="text-sm">{s.department}</span>}
            </div>
            <div>
              <div className="label">Password (lab only)</div>
              {s.password ? (
                <span className="mono">
                  {s.password} <CopyButton value={s.password} />
                </span>
              ) : (
                <span className="text-sm text-slate-400">-</span>
              )}
              <div className="text-xs text-slate-500">Kerberos: {s.kerberos}</div>
            </div>
          </div>
        )}
      </Card>

      <Card title="Run the lifecycle">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Department">
            <select className="input w-auto" value={dept} onChange={(e) => setDept(e.target.value)}>
              {depts.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </Field>
          <button type="button" className="btn-primary" disabled={a.busy || !can('joiner')} onClick={() => run('joiner')} title="Create the account in the chosen department">
            Joiner
          </button>
          <button type="button" className="btn-secondary" disabled={a.busy || !can('mover') || dept === s?.department} onClick={() => run('mover')} title="Move to the chosen department">
            Mover
          </button>
          <button type="button" className="btn-danger" disabled={a.busy || !can('leaver')} onClick={() => run('leaver')}>
            Leaver
          </button>
          <button type="button" className="btn-secondary" disabled={a.busy || !can('rehire')} onClick={() => run('rehire')}>
            Rehire
          </button>
          <button type="button" className="btn-ghost" disabled={a.busy || !can('cleanup')} onClick={() => run('cleanup')}>
            Clean up
          </button>
          {a.busy && <Spinner />}
        </div>
        <ErrorText error={a.error ?? j.error} />
        {log && (
          <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {log.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
      </Card>

      {s && s.stage !== 'none' && j.data && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="What every protocol sees now" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void j.reload()}>Check again</button>}>
            <CheckList checks={j.data.checks} />
            {j.data.facts.decisions && <DecisionTable decisions={j.data.facts.decisions} />}
          </Card>
          <Card title="Test it">
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap gap-2">
                <a className="btn-primary btn-sm" href={signInUrl}>
                  Sign in as {s.displayName} (OIDC)
                </a>
                <a className="btn-secondary btn-sm" href={target === 'keycloak' ? '/saml/keycloak-saml/login?forceAuthn=1' : '/saml/entra-saml/login?forceAuthn=1'}>
                  SAML (ForceAuthn)
                </a>
                <Link className="btn-secondary btn-sm" to="/kerberos">
                  Kerberos: kinit {s.kerberos}
                </Link>
                <Link className="btn-secondary btn-sm" to="/scim-lab">
                  SCIM record
                </Link>
              </div>
              <p className="text-xs text-slate-500">Use a private window, or sign out of the IdP first, so the sign-in really is as {s.displayName}. After a mover step, sign in again: the old session keeps the old roles until a new token arrives.</p>
              {j.data.facts.nextToken && (
                <>
                  <div className="label mt-2">Next token would contain</div>
                  <Json value={j.data.facts.nextToken} maxHeight="max-h-40" />
                </>
              )}
              {j.data.facts.roleSources && j.data.facts.roleSources.length > 0 && (
                <ul className="text-xs text-slate-600">
                  {j.data.facts.roleSources.map((r, i) => (
                    <li key={i}>
                      {r.role} ← {r.source}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>
        </div>
      )}

      {s && s.history.length > 0 && (
        <Card title="History">
          <ul className="space-y-1 text-sm">
            {[...s.history].reverse().map((h, i) => (
              <li key={i}>
                <span className="text-xs text-slate-500">{fmtDateTime(h.at)}</span> <Badge>{h.step}</Badge> <span className="text-slate-700">{h.summary}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {s?.stage === 'none' && !log && <Empty>Pick a department and run Joiner to hire {s.displayName}.</Empty>}
    </div>
  );
}

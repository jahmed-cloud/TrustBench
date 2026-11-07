import { useEffect, useState } from 'react';
import { api, apiRaw, useAction, useApi, type Decision, type Policy, type RbacSubject, type Resource } from '../api.ts';
import { Alert, Badge, Card, Empty, ErrorText, PageHeader, PROTOCOL_TONE, RoleChips, Spinner } from '../components/ui.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';

type Matrix = { resources: Resource[]; rows: Array<{ subject: RbacSubject; decisions: Decision[] }> };

export function RbacPage() {
  const matrix = useApi<Matrix>('/api/rbac/matrix');
  const policy = useApi<{ policy: Policy; roles: string[] }>('/api/rbac/policy');
  useTraceEffect((e) => ['oidc', 'saml', 'kerberos', 'scim'].includes(e.protocol) && /validated|token|logout|service\.(accept|authorize)|scim\.(post|put|patch|delete)/.test(e.step), () => void matrix.reload());
  const [detail, setDetail] = useState<{ subject: RbacSubject; decision: Decision }>();

  return (
    <div>
      <PageHeader
        title="Role-based access control"
        subtitle="Every protocol ends in the same question: what may this user do? The lab normalizes OIDC claims, SAML attributes, Kerberos principals and SCIM users into one identity and evaluates a single policy - and tells you why."
      />
      <div className="space-y-4">
        <Card title="Access matrix" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void matrix.reload()}>Refresh</button>}>
          {!matrix.data?.rows.length ? (
            <Empty>Nobody to evaluate yet. Sign in with OIDC or SAML, run the Kerberos curl action, or provision users through SCIM.</Empty>
          ) : (
            <div className="overflow-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Identity</th>
                    <th>Roles / groups</th>
                    {matrix.data.resources.map((r) => (
                      <th key={r.id} className="text-center">
                        {r.name}
                        <div className="font-normal normal-case text-slate-400">{r.anyOf.join(' | ')}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.data.rows.map((row) => (
                    <tr key={row.subject.key}>
                      <td>
                        <Badge tone={PROTOCOL_TONE[row.subject.protocol] ?? 'slate'}>{row.subject.protocol}</Badge>
                        <div className="mt-0.5 text-sm font-medium">{row.subject.label}</div>
                      </td>
                      <td>
                        <RoleChips roles={[...new Set(row.decisions[0]?.effectiveRoles.map((e) => e.role) ?? [])]} />
                        {row.subject.groups.length > 0 && <div className="mono mt-1 text-slate-500">groups: {row.subject.groups.slice(0, 4).join(', ')}{row.subject.groups.length > 4 ? '…' : ''}</div>}
                      </td>
                      {row.decisions.map((d) => (
                        <td key={d.resource} className="text-center">
                          <button type="button" onClick={() => setDetail({ subject: row.subject, decision: d })} title={d.reason}>
                            {d.allowed ? <Badge tone="green">✓ allow</Badge> : <Badge tone="red">✗ deny</Badge>}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {detail && (
            <div className="mt-3">
              <DecisionView subject={detail.subject} decision={detail.decision} />
            </div>
          )}
        </Card>

        <div className="grid gap-4 xl:grid-cols-2">
          <EnforcedCard subjects={matrix.data?.rows.map((r) => r.subject) ?? []} resources={matrix.data?.resources ?? []} />
          <Card title="Where roles come from">
            <ul className="space-y-2 text-sm text-slate-700">
              <li>
                <Badge tone="indigo">OIDC</Badge> the <code>roles</code> claim - Entra app roles assigned to the user (or to a group the user is in).
              </li>
              <li>
                <Badge tone="violet">SAML</Badge> the role attribute <code>http://schemas.microsoft.com/ws/2008/06/identity/claims/role</code> (Entra adds it automatically when app roles are assigned).
              </li>
              <li>
                <Badge tone="slate">groups</Badge> group object IDs in <code>groups</code> → mapped to roles with the group map below. Watch for groups overage (more than 200 groups in a JWT).
              </li>
              <li>
                <Badge tone="amber">Kerberos</Badge> MIT Kerberos tickets have no group data (no PAC), so the service maps principals to roles.
              </li>
              <li>
                <Badge tone="green">SCIM</Badge> the <code>roles</code> attribute Entra provisions (appRoleAssignments mapping) plus group memberships.
              </li>
            </ul>
            <Alert tone="amber" title="Roles change only on a new token">
              <span className="text-sm">After assigning a role in Entra, sign in again (or refresh tokens). Existing tokens keep the old roles until they expire.</span>
            </Alert>
          </Card>
        </div>

        {policy.data && <PolicyEditor initial={policy.data.policy} roles={policy.data.roles} onSaved={() => { void policy.reload(); void matrix.reload(); }} />}
        <TracePanel protocol="rbac" />
      </div>
    </div>
  );
}

function DecisionView({ subject, decision }: { subject: RbacSubject; decision: Decision }) {
  return (
    <div className={`rounded-lg border p-3 ${decision.allowed ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
      <div className="font-semibold">
        {subject.label} → {decision.resourceName}: {decision.allowed ? 'ALLOW' : 'DENY'}
      </div>
      <div className="mt-1 text-sm">{decision.reason}</div>
      <div className="mt-2 grid gap-2 text-sm md:grid-cols-2">
        <div>
          <div className="label">Requires any of</div>
          <RoleChips roles={decision.requiredAnyOf} />
        </div>
        <div>
          <div className="label">Effective roles (and source)</div>
          {decision.effectiveRoles.length ? (
            <ul className="text-xs">
              {decision.effectiveRoles.map((e) => (
                <li key={e.role + e.source}>
                  <code className={decision.matched.includes(e.role) ? 'font-bold text-emerald-700' : ''}>{e.role}</code> ← {e.source}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-xs text-slate-500">none</span>
          )}
        </div>
      </div>
    </div>
  );
}

function EnforcedCard({ subjects, resources }: { subjects: RbacSubject[]; resources: Resource[] }) {
  const [who, setWho] = useState('');
  const [result, setResult] = useState<{ status: number; body: any }>();
  const a = useAction();
  useEffect(() => {
    if (!who && subjects[0]) setWho(subjects[0].key);
  }, [subjects, who]);
  return (
    <Card title="Call a protected endpoint">
      <p className="muted mb-3">The API answers 401 when nobody is signed in, 403 when the identity lacks the role, 200 otherwise.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={who} onChange={(e) => setWho(e.target.value)}>
          {subjects.length === 0 && <option value="">(nobody signed in)</option>}
          {subjects.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        {resources.map((r) => (
          <button key={r.id} type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => setResult(await apiRaw(`/api/rbac/resource/${r.id}?identity=${encodeURIComponent(who)}`)))}>
            GET {r.id}
          </button>
        ))}
        {a.busy && <Spinner />}
      </div>
      <div className="mt-3 space-y-2">
        {result && (
          <>
            <Badge tone={result.status === 200 ? 'green' : result.status === 401 ? 'amber' : 'red'}>HTTP {result.status}</Badge>
            {result.body?.decision ? <DecisionView subject={result.body.subject} decision={result.body.decision} /> : <Alert tone="amber">{result.body?.reason ?? result.body?.error}</Alert>}
            {result.body?.content && <div className="mono rounded bg-slate-100 p-2">{result.body.content}</div>}
          </>
        )}
        <div className="flex flex-wrap gap-2 pt-1 text-sm">
          Server-rendered pages:
          {resources.map((r) => (
            <a key={r.id} className="text-indigo-600 underline" href={`/protected/${r.id}${who ? `?identity=${encodeURIComponent(who)}` : ''}`} target="_blank" rel="noreferrer">
              /protected/{r.id}
            </a>
          ))}
        </div>
      </div>
    </Card>
  );
}

function PolicyEditor({ initial, roles, onSaved }: { initial: Policy; roles: string[]; onSaved: () => void }) {
  const [p, setP] = useState<Policy>(initial);
  const [newGroup, setNewGroup] = useState('');
  const [newPrincipal, setNewPrincipal] = useState('');
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => setP(initial), [initial]);

  const toggleRes = (id: string, role: string) =>
    setP({ ...p, resources: p.resources.map((r) => (r.id === id ? { ...r, anyOf: r.anyOf.includes(role) ? r.anyOf.filter((x) => x !== role) : [...r.anyOf, role] } : r)) });
  const toggleMap = (map: 'groupRoleMap' | 'kerberosRoleMap', key: string, role: string) => {
    const cur = p[map][key] ?? [];
    setP({ ...p, [map]: { ...p[map], [key]: cur.includes(role) ? cur.filter((x) => x !== role) : [...cur, role] } });
  };
  const removeKey = (map: 'groupRoleMap' | 'kerberosRoleMap', key: string) => {
    const { [key]: _gone, ...rest } = p[map];
    setP({ ...p, [map]: rest });
  };
  const save = () =>
    a.run(async () => {
      await api('/api/rbac/policy', { method: 'PUT', body: { policy: p } });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      onSaved();
    });

  const RoleBoxes = ({ value, onToggle }: { value: string[]; onToggle: (r: string) => void }) => (
    <div className="flex flex-wrap gap-3">
      {roles.map((r) => (
        <label key={r} className="flex items-center gap-1 text-sm">
          <input type="checkbox" className="accent-indigo-600" checked={value.includes(r)} onChange={() => onToggle(r)} /> {r}
        </label>
      ))}
    </div>
  );

  return (
    <Card
      title="Policy"
      actions={
        <>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void a.run(async () => { await api('/api/rbac/policy/reset', { method: 'POST' }); onSaved(); })}>
            Restore defaults
          </button>
          <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => void save()}>
            Save policy
          </button>
          {saved && <span className="text-sm text-emerald-600">✓ Saved</span>}
        </>
      }
    >
      <ErrorText error={a.error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div>
          <div className="label">Resources - roles allowed (any of)</div>
          <div className="space-y-3">
            {p.resources.map((r) => (
              <div key={r.id} className="rounded-lg border border-slate-200 p-2">
                <div className="text-sm font-semibold">{r.name}</div>
                <div className="mb-1 text-xs text-slate-500">{r.description}</div>
                <RoleBoxes value={r.anyOf} onToggle={(role) => toggleRes(r.id, role)} />
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="label">Group → role map</div>
          <p className="mb-2 text-xs text-slate-500">Key = group object ID (Entra groups claim), group name (SAML/SCIM) or SCIM group ID.</p>
          <div className="space-y-2">
            {Object.entries(p.groupRoleMap).map(([g, rs]) => (
              <div key={g} className="rounded-lg border border-slate-200 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono break-all">{g}</span>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => removeKey('groupRoleMap', g)}>
                    ✕
                  </button>
                </div>
                <RoleBoxes value={rs} onToggle={(role) => toggleMap('groupRoleMap', g, role)} />
              </div>
            ))}
            <div className="flex gap-2">
              <input className="input mono" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="group object ID or name" />
              <button type="button" className="btn-secondary btn-sm" onClick={() => { if (newGroup.trim()) { setP({ ...p, groupRoleMap: { ...p.groupRoleMap, [newGroup.trim()]: [] } }); setNewGroup(''); } }}>
                Add
              </button>
            </div>
          </div>
        </div>
        <div>
          <div className="label">Kerberos principal → role map</div>
          <div className="space-y-2">
            {Object.entries(p.kerberosRoleMap).map(([k, rs]) => (
              <div key={k} className="rounded-lg border border-slate-200 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono">{k}</span>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => removeKey('kerberosRoleMap', k)}>
                    ✕
                  </button>
                </div>
                <RoleBoxes value={rs} onToggle={(role) => toggleMap('kerberosRoleMap', k, role)} />
              </div>
            ))}
            <div className="flex gap-2">
              <input className="input mono" value={newPrincipal} onChange={(e) => setNewPrincipal(e.target.value)} placeholder="dave@LAB.LOCAL" />
              <button type="button" className="btn-secondary btn-sm" onClick={() => { if (newPrincipal.trim()) { setP({ ...p, kerberosRoleMap: { ...p.kerberosRoleMap, [newPrincipal.trim()]: [] } }); setNewPrincipal(''); } }}>
                Add
              </button>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

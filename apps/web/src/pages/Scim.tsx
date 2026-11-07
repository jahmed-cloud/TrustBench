import { useState } from 'react';
import { api, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, CopyField, Empty, ErrorText, Json, PageHeader, RoleChips, Spinner } from '../components/ui.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';

type Info = { token: string; localUrl: string; tunnel: { running: boolean; hostname?: string; scimUrl?: string }; users: number; groups: number };
type Res = { id: string; data: Record<string, any>; created: string; modified: string; version: number; groups?: string[] };
type DemoResult = { results: Array<{ name: string; method: string; path: string; status: number; expected: number; ok: boolean }>; kept: boolean };

export function ScimLab() {
  const info = useApi<Info>('/api/scim/info');
  const res = useApi<{ users: Res[]; groups: Res[] }>('/api/scim/resources');
  useTraceEffect((e) => e.protocol === 'scim', () => {
    void res.reload();
    void info.reload();
  });
  const [showToken, setShowToken] = useState(false);
  const [demo, setDemo] = useState<DemoResult>();
  const [selected, setSelected] = useState<Res>();
  const a = useAction();
  const d = info.data;

  return (
    <div>
      <PageHeader
        title="SCIM 2.0 provisioning"
        subtitle="This lab is a SCIM service provider. Entra's provisioning service creates, updates and deactivates users and groups here - exactly like it would in a SaaS app. Every request is logged with Entra's quirks explained."
      />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Connect Entra provisioning">
            {d && (
              <div className="space-y-3">
                {d.tunnel.running ? (
                  <CopyField label="Tenant URL (public, via tunnel)" value={d.tunnel.scimUrl!} where="Enterprise app → Provisioning → Admin Credentials → Tenant URL" />
                ) : (
                  <Alert tone="amber" title="Entra needs a public HTTPS URL">
                    The provisioning service runs in Microsoft's cloud and cannot reach localhost. Start the tunnel (exposes <b>only</b> /scim/v2, behind the token):
                    <pre className="pre mt-2">docker compose --profile tunnel up -d</pre>
                    Then refresh this page to see the URL.
                  </Alert>
                )}
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-600">Secret Token (Bearer)</div>
                    <div className="flex gap-1">
                      <button type="button" className="btn-ghost btn-sm" onClick={() => setShowToken(!showToken)}>
                        {showToken ? 'Hide' : 'Show'}
                      </button>
                      <button type="button" className="btn-ghost btn-sm" onClick={() => void navigator.clipboard.writeText(d.token)}>
                        Copy
                      </button>
                      <button type="button" className="btn-ghost btn-sm" onClick={() => { if (confirm('Rotate the SCIM token? Entra provisioning will fail until you paste the new one.')) void api('/api/scim/token/rotate', { method: 'POST' }).then(() => info.reload()); }}>
                        Rotate
                      </button>
                    </div>
                  </div>
                  <div className="mono mt-0.5 break-all">{showToken ? d.token : '•'.repeat(32)}</div>
                  <div className="mt-1 text-xs text-slate-500">→ Provisioning → Admin Credentials → Secret Token, then click "Test Connection".</div>
                </div>
                <CopyField label="Local URL (for curl / the Microsoft SCIM validator via tunnel)" value={d.localUrl} />
              </div>
            )}
          </Card>

          <Card
            title="Replay an Entra provisioning conversation (no tenant needed)"
            actions={
              <>
                <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => { setDemo(await api('/api/scim/demo', { body: { mode: 'keep' } })); })}>
                  Create user + group
                </button>
                <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => { setDemo(await api('/api/scim/demo', { body: { mode: 'full' } })); })}>
                  Full lifecycle (incl. deprovision)
                </button>
                {a.busy && <Spinner />}
              </>
            }
          >
            <p className="muted">Sends the same requests Entra sends, in the same order: test connection (filter on a random userName), create, duplicate (409), PATCH with capitalised ops and "False" strings, group membership, soft delete (active=false) and delete.</p>
            <ErrorText error={a.error} />
            {demo && (
              <table className="tbl mt-3">
                <thead>
                  <tr>
                    <th>Step</th>
                    <th>Request</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {demo.results.map((r, i) => (
                    <tr key={i}>
                      <td>{r.name}</td>
                      <td className="mono">
                        {r.method} {r.path}
                      </td>
                      <td>
                        <Badge tone={r.ok ? 'green' : 'red'}>
                          {r.status}
                          {r.ok ? '' : ` (expected ${r.expected})`}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card title={`Users (${res.data?.users.length ?? 0})`} actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void res.reload()}>Refresh</button>}>
            {!res.data?.users.length ? (
              <Empty>No users provisioned yet.</Empty>
            ) : (
              <div className="overflow-auto">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>userName</th>
                      <th>Display name</th>
                      <th>Active</th>
                      <th>externalId</th>
                      <th>Roles</th>
                      <th>Groups</th>
                      <th>Modified</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.data.users.map((u) => (
                      <tr key={u.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(u)}>
                        <td className="mono">{u.data.userName}</td>
                        <td>{u.data.displayName}</td>
                        <td>{u.data.active === false ? <Badge tone="red">inactive</Badge> : <Badge tone="green">active</Badge>}</td>
                        <td className="mono text-slate-500">{u.data.externalId}</td>
                        <td>
                          <RoleChips roles={(u.data.roles ?? []).map((r: any) => (typeof r === 'string' ? r : r.value)).filter(Boolean)} empty="-" />
                        </td>
                        <td className="text-xs">{(u.groups ?? []).join(', ')}</td>
                        <td className="text-xs text-slate-500">{new Date(u.modified).toLocaleTimeString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title={`Groups (${res.data?.groups.length ?? 0})`}>
            {!res.data?.groups.length ? (
              <Empty>No groups provisioned yet.</Empty>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Display name</th>
                    <th>externalId</th>
                    <th>Members</th>
                  </tr>
                </thead>
                <tbody>
                  {res.data.groups.map((g) => (
                    <tr key={g.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(g)}>
                      <td>{g.data.displayName}</td>
                      <td className="mono text-slate-500">{g.data.externalId}</td>
                      <td>{(g.data.members ?? []).length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {selected && (
            <Card title={`Resource ${selected.id}`} actions={<button type="button" className="btn-ghost btn-sm" onClick={() => setSelected(undefined)}>Close</button>}>
              <Json value={selected.data} />
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title="Entra provisioning in 6 steps">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
              <li>Enterprise applications → New application → Create your own (non-gallery).</li>
              <li>Provisioning → Get started → Mode: Automatic.</li>
              <li>Paste the Tenant URL and Secret Token → Test Connection.</li>
              <li>Mappings: keep userPrincipalName → userName; add appRoleAssignments → roles if you want roles.</li>
              <li>Users and groups: assign test users (scope = assigned).</li>
              <li>Provision on demand for one user, then watch the trace below.</li>
            </ol>
          </Card>
          <Card title="Entra quirks this endpoint handles">
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
              <li>
                <code>"op": "Replace"</code> / <code>"Add"</code> (capitalised)
              </li>
              <li>
                <code>"active": "False"</code> as a string
              </li>
              <li>Path-less value objects in PATCH</li>
              <li>
                Filtered paths: <code>emails[type eq "work"].value</code>
              </li>
              <li>
                <code>manager</code> sent as a bare ID
              </li>
              <li>Deprovision = PATCH active=false, then DELETE later</li>
            </ul>
          </Card>
        </div>
      </div>
      <div className="mt-4">
        <TracePanel protocol="scim" title="SCIM request log" />
      </div>
    </div>
  );
}

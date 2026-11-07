import { Link } from 'react-router';
import { useApi, type State } from '../api.ts';
import { Badge, Card, PageHeader, PROTOCOL_TONE, RoleChips } from '../components/ui.tsx';
import { StatusBanner } from '../components/StatusBanner.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';

type Service = { name: string; ok: boolean; status?: number; error?: string };
type LabSummary = { id: string; title: string; track: string; completed: number; total: number };

const PROTOCOLS = [
  { to: '/test/oidc', title: 'OpenID Connect', tone: 'indigo', text: 'Sign-in with auth code + PKCE, inspect ID/access tokens, refresh, three kinds of logout.' },
  { to: '/test/oauth2', title: 'OAuth 2.0', tone: 'blue', text: 'Client credentials, device code, API tokens with scopes / app roles, on-behalf-of.' },
  { to: '/test/saml', title: 'SAML 2.0', tone: 'violet', text: 'SP- and IdP-initiated SSO, assertion inspector with validation checks, single logout.' },
  { to: '/kerberos', title: 'Kerberos / SPNEGO', tone: 'amber', text: 'Your own KDC: kinit, service tickets, Negotiate, and drills (wrong SPN, stale keytab, skew).' },
  { to: '/scim-lab', title: 'SCIM 2.0', tone: 'green', text: 'A provisioning target for Entra: users, groups, PATCH quirks, soft-delete, live request log.' },
  { to: '/rbac', title: 'RBAC', tone: 'slate', text: 'App roles and group claims from every protocol, enforced with an explanation for each decision.' },
] as const;

export function Dashboard() {
  const state = useApi<State>('/api/state');
  const services = useApi<Service[]>('/api/services');
  const labs = useApi<LabSummary[]>('/api/labs');
  useTraceEffect(() => true, () => void state.reload());

  const conns = state.data?.connections ?? [];
  const ids = state.data?.identities ?? [];
  const done = (labs.data ?? []).reduce((a, l) => a + l.completed, 0);
  const total = (labs.data ?? []).reduce((a, l) => a + l.total, 0);

  return (
    <div>
      <StatusBanner />
      <PageHeader
        title="TrustBench"
        subtitle="Configure single sign-on against Microsoft Entra ID (and an offline Keycloak), run every flow, and see exactly what goes over the wire. Break things on purpose, read the error, fix it - then reset with one click."
        actions={
          <Link className="btn-primary" to="/labs">
            Start the guided labs →
          </Link>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {PROTOCOLS.map((p) => (
          <Link key={p.to} to={p.to} className="card card-b block transition hover:border-indigo-300 hover:shadow">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-slate-900">{p.title}</div>
              <Badge tone={p.tone}>test →</Badge>
            </div>
            <p className="mt-1 text-sm text-slate-600">{p.text}</p>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Connections" actions={<Link className="btn-secondary btn-sm" to="/connections">Manage</Link>}>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Connection</th>
                  <th>Protocol</th>
                  <th>Status</th>
                  <th className="text-right">Test</th>
                </tr>
              </thead>
              <tbody>
                {conns.map((c) => (
                  <tr key={c.slug}>
                    <td>
                      <div className="font-medium">{c.name}</div>
                      <div className="mono text-slate-500">{c.slug} · {c.provider}</div>
                    </td>
                    <td>
                      <Badge tone={PROTOCOL_TONE[c.protocol]}>{c.protocol.toUpperCase()}</Badge>
                    </td>
                    <td>
                      {c.status.configured ? <Badge tone="green">ready</Badge> : <Badge tone="amber" title={c.status.missing.join(', ')}>needs setup</Badge>}
                    </td>
                    <td className="text-right">
                      {c.status.configured ? (
                        <a className="btn-primary btn-sm" href={c.protocol === 'oidc' ? `/oidc/${c.slug}/login` : `/saml/${c.slug}/login`}>
                          Test login
                        </a>
                      ) : (
                        <Link className="btn-secondary btn-sm" to={`/connections?edit=${c.slug}`}>
                          Configure
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card title="Active test sessions">
            {ids.length === 0 ? (
              <p className="muted">Nobody is signed in. Use "Test login" above - the lab console itself needs no login; only test sign-ins go through the IdP.</p>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Who</th>
                    <th>Via</th>
                    <th>Roles</th>
                    <th className="text-right">Logout</th>
                  </tr>
                </thead>
                <tbody>
                  {ids.map((i) => (
                    <tr key={i.key}>
                      <td>
                        <div className="font-medium">{i.name ?? i.subject}</div>
                        <div className="text-xs text-slate-500">{i.email}</div>
                      </td>
                      <td>
                        <Badge tone={PROTOCOL_TONE[i.protocol]}>{i.protocol.toUpperCase()}</Badge> <span className="mono">{i.connection}</span>
                      </td>
                      <td>
                        <RoleChips roles={i.roles} />
                      </td>
                      <td className="space-x-1 text-right">
                        <a className="btn-secondary btn-sm" href={`/${i.protocol}/${i.connection}/logout?mode=local`}>
                          Local
                        </a>
                        <a className="btn-secondary btn-sm" href={`/${i.protocol}/${i.connection}/logout?mode=idp`}>
                          {i.protocol === 'saml' ? 'SLO' : 'IdP'}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <TracePanel limit={12} title="Recent protocol events" />
        </div>

        <div className="space-y-4">
          <EntraAdminCard />

          <Card title="Guided labs">
            <div className="mb-2 text-sm text-slate-600">
              {done} of {total} checks completed
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-indigo-500" style={{ width: total ? `${(done / total) * 100}%` : '0%' }} />
            </div>
            <ul className="mt-3 space-y-1 text-sm">
              {(labs.data ?? []).slice(0, 6).map((l) => (
                <li key={l.id} className="flex justify-between gap-2">
                  <Link className="truncate text-indigo-700 hover:underline" to={`/labs/${l.id}`}>
                    {l.title}
                  </Link>
                  <span className="shrink-0 text-xs text-slate-500">
                    {l.completed}/{l.total}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Lab services" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void services.reload()}>Refresh</button>}>
            <ul className="space-y-1.5 text-sm">
              {(services.data ?? []).map((s) => (
                <li key={s.name} className="flex items-center justify-between gap-2">
                  <span>{s.name}</span>
                  {s.ok ? <Badge tone="green">up</Badge> : <Badge tone={s.name.includes('profile') ? 'slate' : 'red'}>{s.name.includes('profile') ? 'not started' : 'down'}</Badge>}
                </li>
              ))}
              {!services.data && <li className="muted">Checking…</li>}
            </ul>
            <p className="mt-3 text-xs text-slate-500">
              Optional profiles: <code>docker compose --profile test up -d</code> (Keycloak) · <code>--profile tunnel</code> (public SCIM URL) · <code>--profile tools</code> (Azure CLI sign-in).
            </p>
          </Card>

          <Card title="How the lab works">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
              <li>
                Configure a connection by hand, or let the <Link className="text-indigo-700 underline" to="/entra">Entra ID admin</Link> page create everything with one button.
              </li>
              <li>Register the URLs the lab shows you in Entra (or check what the setup did).</li>
              <li>Test login / logout and inspect tokens or assertions.</li>
              <li>Check role-based access with your app roles.</li>
              <li>Turn on a break-it drill, read the error, fix it.</li>
              <li>Reset and repeat.</li>
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

type EntraStatus = { admin: { signedIn: boolean; upn?: string }; lab: { setUp: boolean; tenantId?: string; createdAt?: string }; job: { kind: string; state: string } | null };

function EntraAdminCard() {
  const s = useApi<EntraStatus>('/api/entra-admin/status');
  const d = s.data;
  return (
    <Card title="Entra ID admin" actions={<Link className="btn-secondary btn-sm" to="/entra">Open</Link>}>
      {!d ? (
        <p className="muted">Checking…</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          <li className="flex items-center justify-between gap-2">
            <span>Admin</span>
            {d.admin.signedIn ? <Badge tone="green">{d.admin.upn}</Badge> : <Badge tone="slate">not connected</Badge>}
          </li>
          <li className="flex items-center justify-between gap-2">
            <span>TrustBench apps</span>
            {d.lab.setUp ? <Badge tone="green">set up</Badge> : <Badge tone="amber">not created</Badge>}
          </li>
          {d.job?.state === 'running' && (
            <li className="flex items-center justify-between gap-2">
              <span>Job</span>
              <Badge tone="blue">{d.job.kind} running</Badge>
            </li>
          )}
        </ul>
      )}
      <p className="mt-2 text-xs text-slate-500">Sign in as an admin to create the app registrations, configure SSO, assign roles, run drills and reset Entra from the GUI.</p>
    </Card>
  );
}

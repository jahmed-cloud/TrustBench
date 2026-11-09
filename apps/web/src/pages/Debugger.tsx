// Sign-in debugger: paste an error, token, SAML message, URL or pick a failed trace event.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, fmtDateTime, fmtTime, qs, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, Empty, ErrorText, Json, PageHeader, PROTOCOL_TONE, Spinner } from '../components/ui.tsx';
import { useTraceEffect } from '../components/trace.tsx';

type Finding = { id: string; label: string; status: 'pass' | 'fail' | 'warn' | 'info'; detail: string; fix?: string; link?: { label: string; to: string } };
type Analysis = { kind: string; summary: string; findings: Finding[]; decoded?: unknown; correlationId?: string; connection?: string };
type Recent = { id: number; ts: string; protocol: string; connection?: string; step: string; summary: string };
type SignInPolicy = { displayName: string; result: string; grantControls: string[]; sessionControls: string[]; authenticationStrength?: string; conditionsNotSatisfied?: string };
type SignIn = {
  id: string;
  createdDateTime: string;
  userPrincipalName: string;
  appDisplayName: string;
  resourceDisplayName?: string;
  correlationId: string;
  errorCode: number;
  failureReason?: string;
  additionalDetails?: string;
  conditionalAccessStatus?: string;
  caHidden: boolean;
  appliedConditionalAccessPolicies: SignInPolicy[];
  authenticationRequirement?: string;
  authenticationProtocol?: string;
  originalTransferMethod?: string;
  previouslySatisfied?: boolean;
  authMethods: Array<{ method: string; detail?: string; succeeded?: boolean; result?: string }>;
  authenticationContexts: string[];
  sessionLifetime: string[];
  explanation?: { code: string; title: string; cause: string; fix: string };
};
type SignInLog = { canReadCa: boolean; signIns: SignIn[] };


const ICON: Record<Finding['status'], [string, string]> = { pass: ['✓', 'text-emerald-600'], fail: ['✗', 'text-rose-600'], warn: ['!', 'text-amber-600'], info: ['i', 'text-sky-600'] };

const EXAMPLES: Array<{ label: string; value: string }> = [
  { label: 'AADSTS50011 error page text', value: "AADSTS50011: The redirect URI 'https://localhost:8443/oidc/entra/callback/' specified in the request does not match the redirect URIs configured for the application. Trace ID: 0d5e Correlation ID: 3f1c2a9e-1111-4c2b-9d3e-123456789abc Timestamp: 2026-11-08" },
  { label: 'Callback with an error', value: 'https://localhost:8443/oidc/entra/callback?error=access_denied&error_description=AADSTS50105%3A+Your+administrator+has+configured+the+application+to+block+users+unless+they+are+specifically+granted+access.' },
  { label: 'Kerberos error', value: 'kinit: Clock skew too great while getting initial credentials' },
  { label: 'State lost', value: 'No admin sign-in in progress (the session cookie did not come back)' },
];

export function SignInDebugger() {
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('event') ? `#${params.get('event')}` : '');
  const [result, setResult] = useState<Analysis>();
  const recent = useApi<Recent[]>('/api/debug/recent');
  const a = useAction();
  useTraceEffect((e) => e.level === 'error' || e.level === 'warn', () => void recent.reload());

  const run = (value = input) =>
    void a.run(async () => {
      setResult(await api<Analysis>('/api/debug/analyze', { body: { input: value } }));
    });
  useEffect(() => {
    if (params.get('event')) run(`#${params.get('event')}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <PageHeader
        title="Sign-in debugger"
        subtitle="Paste what you have - the error page text with the AADSTS code, the callback URL, an ID or access token, a SAMLRequest / SAMLResponse, a Kerberos error - or pick a failed event. You get a checklist with the likely cause, the fix, and where to change it."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="What went wrong?">
            <textarea className="input mono h-36" value={input} onChange={(e) => setInput(e.target.value)} placeholder="AADSTS…, https://…?error=…, eyJ…, PHNhbWxw… or #123 for a trace event" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className="btn-primary" disabled={a.busy || !input.trim()} onClick={() => run()}>
                {a.busy && <Spinner />} Analyze
              </button>
              <span className="text-xs text-slate-500">Examples:</span>
              {EXAMPLES.map((x) => (
                <button key={x.label} type="button" className="btn-ghost btn-sm" onClick={() => { setInput(x.value); run(x.value); }}>
                  {x.label}
                </button>
              ))}
            </div>
            <ErrorText error={a.error} />
          </Card>

          {result && (
            <Card title={<span className="flex items-center gap-2">Result <Badge tone="slate">{result.kind}</Badge></span>}>
              <p className="mb-3 font-medium text-slate-800">{result.summary}</p>
              <ul className="space-y-2">
                {result.findings.map((f, i) => (
                  <li key={`${f.id}-${i}`} className="flex gap-2 text-sm">
                    <span className={`w-4 shrink-0 text-center font-bold ${ICON[f.status][1]}`}>{ICON[f.status][0]}</span>
                    <span className="min-w-0">
                      <span className="font-medium text-slate-800">{f.label}</span>
                      <span className="block break-words text-xs text-slate-600">{f.detail}</span>
                      {f.fix && <span className="mt-0.5 block text-xs text-emerald-800">Fix: {f.fix}</span>}
                      {f.link && (
                        <Link className="text-xs text-indigo-600 underline" to={f.link.to}>
                          {f.link.label} →
                        </Link>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {result.decoded !== undefined && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm text-slate-600">Decoded input</summary>
                  <Json value={result.decoded} />
                </details>
              )}
            </Card>
          )}

          <SignInLogs correlationId={result?.correlationId} />
        </div>

        <Card title="Recent failures" actions={<button type="button" className="btn-ghost btn-sm" onClick={() => void recent.reload()}>Refresh</button>}>
          {!recent.data ? (
            <Spinner />
          ) : recent.data.length === 0 ? (
            <Empty>No failed or warning events. Break something on purpose (a drill) and try again.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.data.map((e) => (
                <li key={e.id} className="py-1.5">
                  <button
                    type="button"
                    className="w-full text-left hover:bg-slate-50"
                    onClick={() => {
                      setInput(`#${e.id}`);
                      setParams({ event: String(e.id) }, { replace: true });
                      run(`#${e.id}`);
                    }}
                  >
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <Badge tone={PROTOCOL_TONE[e.protocol] ?? 'slate'}>{e.protocol}</Badge> #{e.id} · {fmtTime(e.ts)}
                    </div>
                    <div className="line-clamp-2 text-sm text-slate-800">{e.summary}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

/** How each policy result reads to a learner. */
const CA_RESULT: Record<string, { label: string; tone: 'green' | 'red' | 'amber' | 'slate' | 'blue' }> = {
  success: { label: 'applied - passed', tone: 'green' },
  failure: { label: 'applied - blocked', tone: 'red' },
  notApplied: { label: 'not applied', tone: 'slate' },
  reportOnlySuccess: { label: 'report-only - would pass', tone: 'blue' },
  reportOnlyFailure: { label: 'report-only - would block', tone: 'amber' },
  reportOnlyInterrupted: { label: 'report-only - would prompt', tone: 'amber' },
  reportOnlyNotApplied: { label: 'report-only - not applied', tone: 'slate' },
  notAppliedAllAppsExclusion: { label: 'skipped (all-apps exclusion)', tone: 'slate' },
  reportOnlyNotAppliedAllAppsExclusion: { label: 'report-only - skipped (exclusion)', tone: 'slate' },
  unknownFutureValue: { label: 'unknown', tone: 'slate' },
};

function SignInLogs({ correlationId }: { correlationId?: string }) {
  const [log, setLog] = useState<SignInLog>();
  const [showNotApplied, setShowNotApplied] = useState(false);
  const a = useAction();
  const load = (q: Record<string, string>) => void a.run(async () => setLog(await api<SignInLog>(`/api/debug/signins${qs(q)}`)));
  const rows = log?.signIns;
  const hidden = !!log && (!log.canReadCa || rows?.some((r) => r.caHidden));
  return (
    <Card title="Entra sign-in logs">
      <p className="mb-2 text-sm text-slate-600">
        The sign-in log has the real reason: error code, which Conditional Access policy applied (report-only included), and the methods used. Needs an admin connected on <Link className="text-indigo-600 underline" to="/entra">Entra ID admin</Link> with AuditLog.Read.All, and Entra ID P1. Entries appear a few minutes after the sign-in. Read through Graph beta.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {correlationId && (
          <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => load({ correlationId })}>
            Find correlation ID {correlationId.slice(0, 8)}…
          </button>
        )}
        <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => load({ app: 'web' })}>
          Recent: TrustBench - web
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => load({ app: 'saml' })}>
          Recent: TrustBench - SAML
        </button>
        {rows && (
          <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" className="accent-indigo-600" checked={showNotApplied} onChange={(e) => setShowNotApplied(e.target.checked)} />
            show policies that did not apply
          </label>
        )}
        {a.busy && <Spinner />}
      </div>
      {a.error && (
        <div className="mt-2">
          <Alert tone="amber">{a.error}</Alert>
        </div>
      )}
      {hidden && (
        <div className="mt-2">
          <Alert tone="amber" title="Graph is hiding which policy applied">
            You see the overall Conditional Access status only. To see each policy, add the delegated permission <code>Policy.Read.ConditionalAccess</code> (read-only) to the setup app, grant consent and sign in again, and use an admin with Global Reader, Security Reader, Security Administrator or Conditional Access Administrator. The Azure CLI route cannot add permissions.
          </Alert>
        </div>
      )}
      {rows && (
        <div className="mt-3 overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>When</th>
                <th>User / app</th>
                <th>Result</th>
                <th>How they signed in</th>
                <th>Conditional Access</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-slate-500">
                    No entries (yet).
                  </td>
                </tr>
              )}
              {rows.map((r) => {
                const policies = r.appliedConditionalAccessPolicies.filter((p) => showNotApplied || !/notApplied/i.test(p.result));
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap text-xs">{fmtDateTime(r.createdDateTime)}</td>
                    <td>
                      <div className="text-sm">{r.userPrincipalName}</div>
                      <div className="text-xs text-slate-500">
                        {r.appDisplayName}
                        {r.resourceDisplayName && r.resourceDisplayName !== r.appDisplayName ? ` → ${r.resourceDisplayName}` : ''}
                      </div>
                    </td>
                    <td>
                      {r.errorCode === 0 ? (
                        <Badge tone="green">success</Badge>
                      ) : (
                        <>
                          <Badge tone="red">AADSTS{r.errorCode}</Badge>
                          <div className="text-xs text-slate-600">{r.explanation?.title ?? r.failureReason}</div>
                          {r.explanation?.fix && <div className="text-xs text-emerald-800">Fix: {r.explanation.fix}</div>}
                        </>
                      )}
                    </td>
                    <td className="text-xs">
                      {r.authenticationRequirement && <Badge tone={r.authenticationRequirement === 'multiFactorAuthentication' ? 'green' : 'slate'}>{r.authenticationRequirement === 'multiFactorAuthentication' ? 'MFA required' : 'single factor'}</Badge>}
                      {r.authMethods.map((m, i) => (
                        <div key={i} className={m.succeeded === false ? 'text-rose-700' : 'text-slate-700'}>
                          {m.succeeded === false ? '✗' : '✓'} {m.method}
                          {m.detail ? ` (${m.detail})` : ''}
                        </div>
                      ))}
                      {r.previouslySatisfied && <div className="text-slate-500">✓ previously satisfied (the existing session already had MFA; no new prompt)</div>}
                      {r.authenticationProtocol && r.authenticationProtocol !== 'none' && <div className="text-slate-500">protocol: {r.authenticationProtocol}</div>}
                      {r.originalTransferMethod && <div className="text-amber-700">started with: {r.originalTransferMethod}</div>}
                      {r.authenticationContexts.length > 0 && <div className="text-slate-500">auth context: {r.authenticationContexts.join(', ')}</div>}
                      {r.sessionLifetime.length > 0 && <div className="text-slate-500">session: {r.sessionLifetime.join(', ')}</div>}
                    </td>
                    <td className="text-xs">
                      <div className="font-medium">{r.conditionalAccessStatus ?? '-'}</div>
                      {r.caHidden && <div className="text-amber-700">per-policy details hidden</div>}
                      {policies.map((p) => {
                        const res = CA_RESULT[p.result] ?? { label: p.result, tone: 'slate' as const };
                        return (
                          <div key={p.displayName} className="mt-1">
                            <Badge tone={res.tone}>{res.label}</Badge> {p.displayName}
                            {(p.grantControls.length > 0 || p.authenticationStrength) && (
                              <div className="text-slate-500">
                                {[...p.grantControls, ...(p.authenticationStrength ? [`strength: ${p.authenticationStrength}`] : [])].join(', ')}
                              </div>
                            )}
                            {p.sessionControls.length > 0 && <div className="text-slate-500">session: {p.sessionControls.join(', ')}</div>}
                            {p.conditionsNotSatisfied && <div className="text-slate-400">not matched: {p.conditionsNotSatisfied}</div>}
                          </div>
                        );
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-500">
            Phishing-resistant methods: passkey (FIDO2), Windows Hello for Business or platform credential, certificate-based authentication (multifactor). The <code>amr</code> claim only says MFA happened; this log says which method.
          </p>
        </div>
      )}
    </Card>
  );
}

// Flow designer: describe the app, get the protocol, grant, sequence diagram and Entra checklist.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.ts';
import { Alert, Badge, Card, ErrorText, PageHeader, Spinner, Toggle } from '../components/ui.tsx';

type AppType = 'web' | 'spa' | 'mobile' | 'device' | 'daemon' | 'api' | 'legacy' | 'windows';
type Need = 'signin' | 'callApi' | 'callGraph' | 'onBehalfOf' | 'roles' | 'provisioning' | 'logout';
type Step = { from: string; to: string; label: string; note?: string };
type Rec = {
  title: string;
  protocol: string;
  grant: string;
  why: string[];
  avoid: Array<{ flow: string; reason: string }>;
  actors: string[];
  sequence: Step[];
  entra: string[];
  validate: string[];
  extras: string[];
  test: Array<{ label: string; to: string }>;
  setup?: { label: string; to: string };
};

const TYPES: Array<{ id: AppType; icon: string; label: string; text: string }> = [
  { id: 'web', icon: '🖥', label: 'Web app with a server', text: 'Server-rendered or a backend that can keep a secret' },
  { id: 'spa', icon: '⚛', label: 'Single-page app', text: 'React / Angular / Vue in the browser' },
  { id: 'mobile', icon: '📱', label: 'Mobile or desktop app', text: 'iOS, Android, Windows, macOS' },
  { id: 'device', icon: '📺', label: 'Device without a browser', text: 'TV, CLI tool, IoT' },
  { id: 'daemon', icon: '⚙', label: 'Daemon / background job', text: 'No user: scheduled task, service' },
  { id: 'api', icon: '🔌', label: 'Web API', text: 'Called by other apps with a token' },
  { id: 'legacy', icon: '🏢', label: 'Enterprise / SaaS app', text: 'Supports SAML only' },
  { id: 'windows', icon: '🪟', label: 'On-premises Windows app', text: 'Intranet, Integrated Windows Auth' },
];

const NEEDS: Array<{ id: Need; label: string; only?: AppType[] }> = [
  { id: 'callApi', label: 'Calls our own API as the user', only: ['web', 'spa', 'mobile'] },
  { id: 'callGraph', label: 'Calls Microsoft Graph', only: ['web', 'spa', 'mobile', 'daemon', 'device'] },
  { id: 'onBehalfOf', label: 'Calls a downstream API as the user', only: ['api'] },
  { id: 'roles', label: 'Different users get different rights (roles)' },
  { id: 'provisioning', label: 'Accounts must exist before the first sign-in / leavers must be removed' },
  { id: 'logout', label: 'Single sign-out matters' },
];

export function FlowDesigner() {
  const [appType, setAppType] = useState<AppType>('web');
  const [audience, setAudience] = useState<'workforce' | 'multitenant' | 'customers'>('workforce');
  const [needs, setNeeds] = useState<Need[]>(['roles']);
  const [hasBackend, setHasBackend] = useState(false);
  const [canKeepSecret, setCanKeepSecret] = useState(true);
  const [runsInAzure, setRunsInAzure] = useState(false);
  const [rec, setRec] = useState<Rec>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const body = { appType, audience, needs: needs.filter((n) => !NEEDS.find((x) => x.id === n)?.only || NEEDS.find((x) => x.id === n)!.only!.includes(appType)), hasBackend, canKeepSecret, runsInAzure };
    api<Rec>('/api/flows/recommend', { body }).then(
      (r) => {
        setRec(r);
        setError(undefined);
      },
      (e) => setError(e.message),
    );
  }, [appType, audience, needs, hasBackend, canKeepSecret, runsInAzure]);

  return (
    <div>
      <PageHeader title="Flow designer" subtitle="Describe the application; get the protocol and grant to use, the flows to avoid, the message sequence, and what to configure in Entra ID - with a link to try it in TrustBench." />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4">
          <Card title="1 · What kind of app?">
            <div className="grid gap-2">
              {TYPES.map((t) => (
                <button key={t.id} type="button" onClick={() => setAppType(t.id)} className={`flex items-start gap-2 rounded-lg border p-2 text-left ${appType === t.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                  <span className="text-lg">{t.icon}</span>
                  <span>
                    <span className="block text-sm font-medium">{t.label}</span>
                    <span className="block text-xs text-slate-500">{t.text}</span>
                  </span>
                </button>
              ))}
            </div>
          </Card>
          <Card title="2 · Who signs in?">
            <div className="space-y-1 text-sm">
              {(
                [
                  ['workforce', 'Our own employees (one tenant)'],
                  ['multitenant', 'Employees of other organizations too'],
                  ['customers', 'Customers / consumers'],
                ] as const
              ).map(([v, l]) => (
                <label key={v} className="flex items-center gap-2">
                  <input type="radio" className="accent-indigo-600" checked={audience === v} onChange={() => setAudience(v)} /> {l}
                </label>
              ))}
            </div>
          </Card>
          <Card title="3 · What does it need?">
            <div className="space-y-2">
              {NEEDS.filter((n) => !n.only || n.only.includes(appType)).map((n) => (
                <Toggle key={n.id} checked={needs.includes(n.id)} onChange={(v) => setNeeds(v ? [...needs, n.id] : needs.filter((x) => x !== n.id))} label={n.label} />
              ))}
              {appType === 'spa' && <Toggle checked={hasBackend} onChange={setHasBackend} label="It has its own backend we control" help="Then a backend-for-frontend is the safer design." />}
              {(appType === 'web' || appType === 'daemon' || appType === 'api') && <Toggle checked={canKeepSecret} onChange={setCanKeepSecret} label="It can keep a secret or certificate" />}
              {(appType === 'web' || appType === 'daemon' || appType === 'api') && <Toggle checked={runsInAzure} onChange={setRunsInAzure} label="It runs in Azure" help="Managed identity: no credential to store or rotate." />}
            </div>
          </Card>
        </div>

        <div className="space-y-4 xl:col-span-2">
          <ErrorText error={error} />
          {!rec ? (
            <Spinner />
          ) : (
            <>
              <Card title={rec.title}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="indigo">{rec.protocol}</Badge>
                  <span className="font-medium text-slate-800">{rec.grant}</span>
                </div>
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
                  {rec.why.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  {rec.test.map((t) => (
                    <Link key={t.to + t.label} className="btn-secondary btn-sm" to={t.to}>
                      {t.label} →
                    </Link>
                  ))}
                  {rec.setup && (
                    <Link className="btn-primary btn-sm" to={rec.setup.to}>
                      {rec.setup.label}
                    </Link>
                  )}
                </div>
              </Card>
              <Card title="Sequence">
                <SequenceDiagram actors={rec.actors} steps={rec.sequence} />
              </Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Configure in Entra ID">
                  <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                    {rec.entra.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </Card>
                <Card title="Validate">
                  <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                    {rec.validate.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </Card>
              </div>
              <Card title="Avoid">
                <ul className="space-y-1 text-sm">
                  {rec.avoid.map((x) => (
                    <li key={x.flow}>
                      <span className="font-medium text-rose-700">✗ {x.flow}</span> <span className="text-slate-600">- {x.reason}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              {rec.extras.length > 0 && (
                <Alert tone="blue" title="Also consider">
                  <ul className="list-disc pl-5">
                    {rec.extras.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </Alert>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SequenceDiagram({ actors, steps }: { actors: string[]; steps: Step[] }) {
  const colW = 200;
  const width = Math.max(560, actors.length * colW);
  const x = (a: string) => (actors.indexOf(a) + 0.5) * (width / actors.length);
  const rowH = 46;
  const top = 44;
  const height = top + steps.length * rowH + 20;
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ minWidth: width * 0.8 }} className="text-slate-700" role="img" aria-label="Sequence diagram">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="currentColor" />
          </marker>
        </defs>
        {actors.map((a) => (
          <g key={a}>
            <rect x={x(a) - 80} y={4} width={160} height={28} rx={6} className="fill-indigo-50 stroke-indigo-300" />
            <text x={x(a)} y={22} textAnchor="middle" className="fill-indigo-900 text-[12px] font-semibold">
              {a}
            </text>
            <line x1={x(a)} y1={32} x2={x(a)} y2={height - 8} className="stroke-slate-300" strokeDasharray="4 4" />
          </g>
        ))}
        {steps.map((s, i) => {
          const y = top + i * rowH + 26;
          const x1 = x(s.from);
          const x2 = x(s.to);
          const self = x1 === x2;
          const mid = self ? x1 + 60 : (x1 + x2) / 2;
          return (
            <g key={i}>
              {self ? (
                <path d={`M${x1},${y - 8} h40 v16 h-40`} fill="none" stroke="currentColor" markerEnd="url(#arrow)" />
              ) : (
                <line x1={x1} y1={y} x2={x2 + (x2 > x1 ? -4 : 4)} y2={y} stroke="currentColor" strokeWidth={1.4} markerEnd="url(#arrow)" />
              )}
              <text x={mid} y={y - 6} textAnchor="middle" className="fill-slate-800 text-[11px]">
                <tspan className="fill-slate-400">{i + 1}. </tspan>
                {s.label.length > 90 ? `${s.label.slice(0, 88)}…` : s.label}
              </text>
              {s.note && (
                <text x={mid} y={y + 14} textAnchor="middle" className="fill-emerald-700 text-[10px] italic">
                  {s.note}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

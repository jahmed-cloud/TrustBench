import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, useAction, useApi, type Identity, type OAuthToken } from '../api.ts';
import { Alert, Badge, Card, Countdown, ErrorText, Field, Json, PageHeader, Spinner, Toggle } from '../components/ui.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';
import { ClaimsTable, ConnectionPicker, NotConfigured, TokenBox, explain, useClaimDictionary, useConnection } from '../components/identity.tsx';

type CallResult = { request: { method: string; url: string; token: string }; status: number; wwwAuthenticate: string | null; body: any };

export function OAuth2Flows() {
  const { conn, list, select } = useConnection('oidc');
  const tokens = useApi<Record<string, OAuthToken>>(conn ? `/api/oauth2/${conn.slug}/tokens` : null);
  const session = useApi<{ identities: Identity[] }>('/api/session');
  useTraceEffect((e) => e.protocol === 'oauth2' || e.protocol === 'oidc', () => {
    void tokens.reload();
    void session.reload();
  });
  const dict = useClaimDictionary();
  if (!conn) return <Alert tone="amber">No OIDC connection exists yet.</Alert>;
  const user = session.data?.identities.find((i) => i.key === `oidc:${conn.slug}`);
  const isEntra = conn.provider === 'entra';
  const all = tokens.data ?? {};

  return (
    <div>
      <PageHeader
        title="OAuth 2.0 flows"
        subtitle="OAuth is about access to APIs, not sign-in. Get tokens with different grants, then call the protected lab API and see how it checks audience, scopes (delegated) and app roles (application)."
        actions={<ConnectionPicker list={list} conn={conn} select={select} />}
      />
      <div className="space-y-4">
        <NotConfigured conn={conn} />
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="1. Delegated token for the lab API (refresh token grant)">
            <p className="muted mb-3">
              Uses your sign-in's refresh token to get an access token whose <code>aud</code> is the lab API. {isEntra && 'Entra refresh tokens are multi-resource: one refresh token, many APIs.'}
            </p>
            {!user ? (
              <Alert tone="amber">
                Sign in first on the <Link className="underline" to={`/test/oidc?conn=${conn.slug}`}>OIDC page</Link> (with offline_access).
              </Alert>
            ) : (
              <ApiTokenButtons slug={conn.slug} hasWrite={!!conn.config.apiWriteScope} onDone={() => void tokens.reload()} />
            )}
            <div className="mt-2 text-xs text-slate-500">
              Scope: <span className="mono">{conn.config.apiScope || '(configure "Lab API scope" on the connection)'}</span>
            </div>
          </Card>
          <ClientCredentialsCard slug={conn.slug} defaultScope={isEntra ? (conn.config.apiAppId ? `api://${conn.config.apiAppId}/.default` : '') : String(conn.config.apiScope ?? '')} onDone={() => void tokens.reload()} />
          {conn.capabilities?.deviceCode !== false && <DeviceCodeCard slug={conn.slug} defaultPublic={isEntra} onDone={() => void tokens.reload()} />}
          <CallApiCard slug={conn.slug} obo={!!conn.capabilities?.obo} available={{ user: !!user?.oidc?.accessToken, id_token: !!user?.oidc?.idToken, api: !!all.api, client_credentials: !!all.client_credentials, device_code: !!all.device_code }} />
        </div>

        <Card title="Tokens held in this session">
          {Object.keys(all).length === 0 && !user ? (
            <p className="muted">No tokens yet.</p>
          ) : (
            <div className="space-y-3">
              {user?.oidc?.accessToken && <TokenBox label="user - access token from sign-in" token={user.oidc.accessToken} note="Usually for Microsoft Graph (aud 00000003-…)." />}
              {Object.values(all).map((t) => (
                <details key={t.kind} className="rounded-lg border border-slate-200 p-2" open>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-semibold">
                    {t.kind} <Countdown until={t.expiresAt} /> {t.scope && <span className="mono font-normal text-slate-500">scope: {t.scope}</span>}
                  </summary>
                  <div className="mt-2 space-y-2">
                    <TokenBox label="access token" token={t.accessToken} />
                    <ClaimsTable claims={explain(t.claims, dict)} highlight={['aud', 'iss', 'scp', 'roles', 'azp', 'appid', 'idtyp']} />
                  </div>
                </details>
              ))}
            </div>
          )}
        </Card>
        <TracePanel protocol={['oauth2']} connection={conn.slug} />
      </div>
    </div>
  );
}

function ApiTokenButtons({ slug, hasWrite, onDone }: { slug: string; hasWrite: boolean; onDone: () => void }) {
  const a = useAction();
  const [warning, setWarning] = useState('');
  const get = (write: boolean) =>
    a.run(async () => {
      const r = await api<{ warning?: string }>(`/api/oauth2/${slug}/api-token`, { body: { write } });
      setWarning(r?.warning ?? '');
      onDone();
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => void get(false)}>
        Get API token (Lab.Read)
      </button>
      {hasWrite && (
        <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void get(true)}>
          Get API token (Lab.Read + Lab.Write)
        </button>
      )}
      {a.busy && <Spinner />}
      <ErrorText error={a.error} />
      {warning && (
        <div className="w-full">
          <Alert tone="amber" title="Scope missing from the token">{warning}</Alert>
        </div>
      )}
    </div>
  );
}

function ClientCredentialsCard({ slug, defaultScope, onDone }: { slug: string; defaultScope: string; onDone: () => void }) {
  const [scope, setScope] = useState(defaultScope);
  const a = useAction();
  return (
    <Card title="2. Client credentials (app-only, no user)">
      <p className="muted mb-3">
        A daemon authenticates as itself. Permissions arrive as <code>roles</code> (application permissions / app roles assigned to the client), never <code>scp</code>. For Entra the scope is always <code>&lt;resource&gt;/.default</code>.
      </p>
      <Field label="scope">
        <input className="input mono" value={scope} onChange={(e) => setScope(e.target.value)} placeholder="api://<api app id>/.default" />
      </Field>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => { await api(`/api/oauth2/${slug}/client-credentials`, { body: { scope } }); onDone(); })}>
          Request app-only token
        </button>
        {a.busy && <Spinner />}
      </div>
      <div className="mt-2">
        <ErrorText error={a.error} />
      </div>
    </Card>
  );
}

function DeviceCodeCard({ slug, defaultPublic, onDone }: { slug: string; defaultPublic: boolean; onDone: () => void }) {
  const [scope, setScope] = useState('openid profile offline_access');
  const [publicClient, setPublicClient] = useState(defaultPublic);
  const [flow, setFlow] = useState<any>();
  const a = useAction();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);

  useEffect(() => () => clearInterval(timer.current), []);
  const poll = (id: string) => {
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      try {
        const f = await api(`/api/oauth2/device/${id}`);
        setFlow(f);
        if (f.status !== 'pending') {
          clearInterval(timer.current);
          onDone();
        }
      } catch {
        clearInterval(timer.current);
      }
    }, 3000);
  };

  return (
    <Card title="3. Device code flow">
      <p className="muted mb-3">For devices without a browser (CLIs, TVs). The device shows a code; you enter it on another device while the app polls the token endpoint.</p>
      {!flow || flow.status !== 'pending' ? (
        <>
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="scope">
              <input className="input mono" value={scope} onChange={(e) => setScope(e.target.value)} />
            </Field>
            <div className="pt-5">
              <Toggle checked={publicClient} onChange={setPublicClient} label="Public client (no secret)" help='Entra: needs "Allow public client flows" = Yes' />
            </div>
          </div>
          <button
            type="button"
            className="btn-primary btn-sm mt-3"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                const f = await api(`/api/oauth2/${slug}/device/start`, { body: { scope, publicClient } });
                setFlow({ id: f.id, status: 'pending', response: f });
                poll(f.id);
              })
            }
          >
            Start device flow
          </button>
          {flow?.status === 'complete' && <div className="mt-3"><Alert tone="green" title="Device flow complete">The token is listed below as "device_code".</Alert></div>}
          {flow?.status === 'error' && (
            <div className="mt-3">
              <Alert tone="red" title="Device flow failed">
                {flow.error?.error_description ?? flow.error?.message}
              </Alert>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-2 text-center">
          <div className="text-sm text-slate-600">On any device, open</div>
          <a className="font-semibold text-indigo-700 underline" href={flow.response.verification_uri} target="_blank" rel="noreferrer">
            {flow.response.verification_uri}
          </a>
          <div className="text-sm text-slate-600">and enter the code</div>
          <div className="mono text-3xl font-bold tracking-widest text-slate-900">{flow.response.user_code}</div>
          <div className="text-xs text-slate-500">
            <Spinner /> polling every {flow.response.interval ?? 5}s - expires in {Math.round((flow.response.expires_in ?? 900) / 60)} min
          </div>
          <button type="button" className="btn-ghost btn-sm" onClick={() => void api(`/api/oauth2/device/${flow.id}/cancel`, { method: 'POST' }).then(() => { clearInterval(timer.current); setFlow(undefined); })}>
            Cancel
          </button>
        </div>
      )}
      <div className="mt-2">
        <ErrorText error={a.error} />
      </div>
    </Card>
  );
}

const TOKEN_LABELS: Record<string, string> = {
  api: 'API token (delegated)',
  client_credentials: 'App-only token',
  device_code: 'Device code token',
  user: 'Sign-in access token (Graph)',
  id_token: 'ID token (wrong on purpose)',
  none: 'No token',
};

function CallApiCard({ slug, obo, available }: { slug: string; obo: boolean; available: Record<string, boolean> }) {
  const [token, setToken] = useState('api');
  const [method, setMethod] = useState<'GET' | 'POST'>('GET');
  const [path, setPath] = useState('/data');
  const [result, setResult] = useState<CallResult>();
  const a = useAction();
  return (
    <Card title="4. Call the protected lab API">
      <p className="muted mb-3">
        <code>GET /data</code> needs scope <code>Lab.Read</code> or app role <code>Lab.Read.All</code>; <code>POST /data</code> needs <code>Lab.Write</code> / <code>Lab.Write.All</code>. {obo && <><code>/obo/me</code> makes the API call Graph on your behalf (on-behalf-of).</>}
      </p>
      <div className="grid gap-2 md:grid-cols-3">
        <Field label="Bearer token">
          <select className="input" value={token} onChange={(e) => setToken(e.target.value)}>
            {Object.entries(TOKEN_LABELS).map(([k, v]) => (
              <option key={k} value={k} disabled={k !== 'none' && !available[k]}>
                {v}
                {k !== 'none' && !available[k] ? ' - not obtained yet' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Method">
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}>
            <option>GET</option>
            <option>POST</option>
          </select>
        </Field>
        <Field label="Path">
          <select className="input" value={path} onChange={(e) => setPath(e.target.value)}>
            <option value="/public">/public (no auth)</option>
            <option value="/data">/data</option>
            {obo && <option value="/obo/me">/obo/me (OBO → Graph)</option>}
          </select>
        </Field>
      </div>
      <button type="button" className="btn-primary btn-sm mt-3" disabled={a.busy} onClick={() => void a.run(async () => setResult(await api<CallResult>(`/api/oauth2/${slug}/call`, { body: { token, method, path } })))}>
        {a.busy && <Spinner />} Send request
      </button>
      <div className="mt-3 space-y-2">
        <ErrorText error={a.error} />
        {result && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={result.status < 300 ? 'green' : result.status === 401 ? 'amber' : 'red'}>HTTP {result.status}</Badge>
              <span className="mono">
                {result.request.method} {result.request.url}
              </span>
            </div>
            {result.wwwAuthenticate && (
              <div className="text-sm">
                <span className="font-semibold">WWW-Authenticate:</span> <span className="mono break-all">{result.wwwAuthenticate}</span>
              </div>
            )}
            {result.body?.decision?.reason && <Alert tone={result.status < 300 ? 'green' : 'amber'}>{result.body.decision.reason}</Alert>}
            {result.body?.error_description && <Alert tone="amber">{result.body.error_description}</Alert>}
            <Json value={result.body} maxHeight="max-h-72" />
            <p className="text-xs text-slate-500">401 = the API cannot accept the token (missing, expired, wrong audience/issuer). 403 = valid token, but the scope/role is missing.</p>
          </>
        )}
      </div>
    </Card>
  );
}

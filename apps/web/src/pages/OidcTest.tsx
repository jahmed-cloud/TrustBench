import { useState } from 'react';
import { Link } from 'react-router';
import { api, qs, useAction, useApi, type Identity } from '../api.ts';
import { Alert, Badge, Card, Countdown, ErrorText, Field, Json, KV, PageHeader, RoleChips, Spinner, Tabs, Toggle } from '../components/ui.tsx';
import { StatusBanner } from '../components/StatusBanner.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';
import { ClaimsTable, ConnectionPicker, DrillsCard, NotConfigured, TokenBox, useConnection } from '../components/identity.tsx';

const HIGHLIGHT = ['iss', 'aud', 'sub', 'oid', 'tid', 'roles', 'groups', 'scp', 'amr', 'acr', 'nonce', 'exp'];

export function OidcTest() {
  const { conn, list, select } = useConnection('oidc');
  const session = useApi<{ identities: Identity[] }>('/api/session');
  useTraceEffect((e) => e.protocol === 'oidc', () => void session.reload());

  const identity = conn ? session.data?.identities.find((i) => i.key === `oidc:${conn.slug}`) : undefined;

  return (
    <div>
      <StatusBanner />
      <PageHeader
        title="OpenID Connect"
        subtitle="Authorization code flow with PKCE: the browser goes to the IdP, comes back with a code, and the lab server redeems it for tokens and validates the ID token (signature, issuer, audience, expiry, nonce)."
        actions={conn && <ConnectionPicker list={list} conn={conn} select={select} />}
      />
      {!conn ? (
        <Alert tone="amber">No OIDC connection exists. Create one on the Connections page.</Alert>
      ) : (
        <div className="space-y-4">
          <NotConfigured conn={conn} />
          <div className="grid gap-4 xl:grid-cols-3">
            <div className="space-y-4 xl:col-span-2">
              <SignInCard slug={conn.slug} defaultScopes={String(conn.config.scopes ?? '')} hasApi={!!conn.config.apiScope} apiScopeAuto={conn.capabilities ? !conn.capabilities.refreshUpscope : false} disabled={!conn.status.configured} signedIn={!!identity} />
              {identity ? (
                <SessionCard identity={identity} slug={conn.slug} graph={!!conn.capabilities?.graph} onChange={() => void session.reload()} />
              ) : (
                <Card title="Session">
                  <p className="muted">Not signed in with this connection.</p>
                </Card>
              )}
              <LogoutCard slug={conn.slug} signedIn={!!identity} frontchannel={conn.endpoints.frontchannel} onChange={() => void session.reload()} />
            </div>
            <div className="space-y-4">
              <DrillsCard slug={conn.slug} protocol="oidc" />
              <Card title="Check access with your roles">
                <p className="muted mb-2">Server-rendered pages that enforce the lab's RBAC policy:</p>
                <div className="flex flex-wrap gap-2">
                  {['viewer', 'editor', 'admin'].map((r) => (
                    <a key={r} className="btn-secondary btn-sm" href={`/protected/${r}?identity=oidc:${conn.slug}`} target="_blank" rel="noreferrer">
                      /protected/{r}
                    </a>
                  ))}
                </div>
                <Link className="mt-2 inline-block text-sm text-indigo-600 underline" to="/rbac">
                  Open the RBAC playground →
                </Link>
              </Card>
            </div>
          </div>
          <TracePanel protocol={['oidc', 'oauth2', 'rbac']} connection={conn.slug} />
        </div>
      )}
    </div>
  );
}

function SignInCard({ slug, defaultScopes, hasApi, apiScopeAuto, disabled, signedIn }: { slug: string; defaultScopes: string; hasApi: boolean; apiScopeAuto: boolean; disabled: boolean; signedIn: boolean }) {
  const [o, setO] = useState({ prompt: '', login_hint: '', domain_hint: '', max_age: '', response_mode: '', scope: '', include_api_scope: false, acr_values: '', claims: '', ui_locales: '' });
  const [advanced, setAdvanced] = useState(false);
  const set = (k: keyof typeof o, v: string | boolean) => setO({ ...o, [k]: v });
  const url = (extra: Partial<typeof o> = {}) => `/oidc/${slug}/login${qs({ ...o, ...extra })}`;

  return (
    <Card title="Sign in" actions={signedIn && <Badge tone="green">signed in</Badge>}>
      <div className="flex flex-wrap gap-2">
        <a className={`btn-primary ${disabled ? 'pointer-events-none opacity-50' : ''}`} href={url()}>
          Sign in
        </a>
        <a className="btn-secondary" href={url({ prompt: 'login' })} title="prompt=login - force the user to enter credentials">
          Force re-auth
        </a>
        <a className="btn-secondary" href={url({ prompt: 'select_account' })} title="prompt=select_account - account picker">
          Pick account
        </a>
        <a className="btn-secondary" href={url({ prompt: 'none' })} title="prompt=none - silent; fails with AADSTS50058 / login_required if there is no IdP session">
          Silent (prompt=none)
        </a>
        <a className="btn-secondary" href={url({ prompt: 'consent' })} title="prompt=consent - show the consent screen again">
          Re-consent
        </a>
        <button type="button" className="btn-ghost" onClick={() => setAdvanced(!advanced)}>
          {advanced ? 'Hide' : 'More'} options
        </button>
      </div>
      {advanced && (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <Field label="prompt">
            <select className="input" value={o.prompt} onChange={(e) => set('prompt', e.target.value)}>
              <option value="">(none)</option>
              <option>login</option>
              <option>consent</option>
              <option>select_account</option>
              <option>none</option>
            </select>
          </Field>
          <Field label="login_hint" help="Pre-fills the username (UPN).">
            <input className="input" value={o.login_hint} onChange={(e) => set('login_hint', e.target.value)} placeholder="alice@contoso.com" />
          </Field>
          <Field label="domain_hint" help="Skips home-realm discovery (e.g. federated domains).">
            <input className="input" value={o.domain_hint} onChange={(e) => set('domain_hint', e.target.value)} placeholder="contoso.com" />
          </Field>
          <Field label="max_age (seconds)" help="Require a recent sign-in; adds auth_time.">
            <input className="input" value={o.max_age} onChange={(e) => set('max_age', e.target.value)} placeholder="300" />
          </Field>
          <Field label="response_mode">
            <select className="input" value={o.response_mode} onChange={(e) => set('response_mode', e.target.value)}>
              <option value="">(connection default)</option>
              <option value="query">query</option>
              <option value="form_post">form_post</option>
            </select>
          </Field>
          <Field label="scope (override)" help={`Default: ${defaultScopes}`}>
            <input className="input" value={o.scope} onChange={(e) => set('scope', e.target.value)} placeholder={defaultScopes} />
          </Field>
          <Field label="acr_values">
            <input className="input" value={o.acr_values} onChange={(e) => set('acr_values', e.target.value)} />
          </Field>
          <Field label="ui_locales">
            <input className="input" value={o.ui_locales} onChange={(e) => set('ui_locales', e.target.value)} placeholder="de-DE" />
          </Field>
          <Field label="claims (JSON)" help='e.g. {"id_token":{"auth_time":{"essential":true}}}'>
            <input className="input mono" value={o.claims} onChange={(e) => set('claims', e.target.value)} />
          </Field>
          {hasApi && apiScopeAuto && (
            <p className="muted md:col-span-3">
              This IdP can only narrow scopes on a refresh, never add them, so the lab requests the Lab API scope at every sign-in. Entra is different: its refresh tokens can be redeemed for any consented API later.
            </p>
          )}
          {hasApi && !apiScopeAuto && (
            <div className="md:col-span-3">
              <Toggle checked={o.include_api_scope} onChange={(v) => set('include_api_scope', v)} label="Also request the Lab API scope" help="With Entra this combines Graph + your API in one request: expect AADSTS28000 (one resource per token). Good drill." />
            </div>
          )}
          <div className="md:col-span-3">
            <a className="btn-primary" href={url()}>
              Sign in with these options
            </a>
            <span className="mono ml-3 break-all text-slate-500">{url()}</span>
          </div>
        </div>
      )}
    </Card>
  );
}

function SessionCard({ identity, slug, graph, onChange }: { identity: Identity; slug: string; graph: boolean; onChange: () => void }) {
  const [tab, setTab] = useState<'summary' | 'id' | 'access' | 'raw' | 'calls'>('summary');
  const [callResult, setCallResult] = useState<{ title: string; body: unknown }>();
  const a = useAction();
  const o = identity.oidc ?? {};
  const call = (title: string, fn: () => Promise<unknown>) =>
    a.run(async () => {
      try {
        setCallResult({ title, body: await fn() });
      } catch (e: any) {
        setCallResult({ title, body: e.body ?? e.message });
      }
      setTab('calls');
      onChange();
    });

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Signed in as {identity.name ?? identity.subject}
          <Countdown until={o.expiresAt} />
        </span>
      }
      actions={
        <>
          <button type="button" className="btn-secondary btn-sm" disabled={a.busy || !o.refreshToken} title={o.refreshToken ? 'refresh_token grant' : 'No refresh token - add offline_access to the scopes'} onClick={() => void call('Refresh token grant', () => api(`/api/oidc/${slug}/refresh`, { method: 'POST' }))}>
            Refresh tokens
          </button>
          <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void call('UserInfo endpoint', () => api(`/api/oidc/${slug}/userinfo`))}>
            UserInfo
          </button>
          {graph && (
            <>
              <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void call('Graph /me', () => api(`/api/oidc/${slug}/graph/me`))}>
                Graph /me
              </button>
              <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void call('Graph /me/memberOf', () => api(`/api/oidc/${slug}/graph/memberOf`))}>
                Groups (Graph)
              </button>
            </>
          )}
          {a.busy && <Spinner />}
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'summary', label: 'Summary' },
          { id: 'id', label: 'ID token claims' },
          { id: 'access', label: 'Access token claims' },
          { id: 'raw', label: 'Raw tokens' },
          { id: 'calls', label: 'Call results' },
        ]}
      />
      {tab === 'summary' && (
        <div className="space-y-3">
          <KV
            rows={[
              ['Name', identity.name],
              ['Email / UPN', identity.email],
              ['Subject (sub)', <span className="mono">{identity.subject}</span>],
              ['Object ID (oid)', <span className="mono">{String(identity.claims.oid ?? '-')}</span>],
              ['Tenant (tid)', <span className="mono">{String(identity.claims.tid ?? '-')}</span>],
              ['Roles', <RoleChips roles={identity.roles} empty="none - assign an app role in Entra (Enterprise app → Users and groups)" />],
              ['Groups', identity.groups.length ? <span className="mono">{identity.groups.join(', ')}</span> : <span className="text-xs text-slate-400">none in token</span>],
              ['Scopes granted', <span className="mono">{o.scope ?? '-'}</span>],
              ['Refresh token', o.refreshToken ? <Badge tone="green">yes</Badge> : <Badge tone="slate">no (add offline_access)</Badge>],
              ['Signed in', new Date(identity.signedInAt).toLocaleString()],
              ['Last refresh', o.refreshedAt ? new Date(o.refreshedAt).toLocaleString() : '-'],
            ]}
          />
          {identity.notes?.map((n) => (
            <Alert key={n} tone="amber">
              {n}
            </Alert>
          ))}
        </div>
      )}
      {tab === 'id' && <ClaimsTable claims={identity.explainedClaims} highlight={HIGHLIGHT} />}
      {tab === 'access' &&
        (identity.explainedAccessClaims ? (
          <div className="space-y-2">
            {o.accessTokenHeader && (o.accessTokenHeader as any).nonce ? (
              <Alert tone="amber" title="This access token is for Microsoft Graph">
                Its header carries a nonce, so only Graph can validate it. Your own APIs must never accept it - request a token for your API instead (OAuth 2.0 page).
              </Alert>
            ) : null}
            <ClaimsTable claims={identity.explainedAccessClaims} highlight={HIGHLIGHT} />
          </div>
        ) : (
          <p className="muted">The access token is opaque (not a JWT) - only its audience can read it.</p>
        ))}
      {tab === 'raw' && (
        <div className="space-y-2">
          <TokenBox label="ID token" token={o.idToken} note="Proves who signed in, to THIS client. Never send it to an API." />
          <TokenBox label="Access token" token={o.accessToken} note="For the resource in its aud claim." />
          <TokenBox label="Refresh token" token={o.refreshToken} note="Opaque to clients. Keep it secret; it can mint new access tokens." />
        </div>
      )}
      {tab === 'calls' && (
        <div>
          <ErrorText error={a.error} />
          {callResult ? (
            <>
              <div className="mb-1 text-sm font-semibold">{callResult.title}</div>
              <Json value={callResult.body} />
            </>
          ) : (
            <p className="muted">Use the buttons above to call the UserInfo endpoint or Microsoft Graph with the access token.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function LogoutCard({ slug, signedIn, frontchannel, onChange }: { slug: string; signedIn: boolean; frontchannel: string; onChange: () => void }) {
  const [frame, setFrame] = useState(false);
  return (
    <Card title="Logout - three different things">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="font-semibold">1. Local logout</div>
          <p className="mt-1 text-xs text-slate-600">Clears only the lab's session. The IdP cookie survives, so the next sign-in is silent - try it.</p>
          <a className={`btn-secondary btn-sm mt-2 ${signedIn ? '' : 'pointer-events-none opacity-50'}`} href={`/oidc/${slug}/logout?mode=local`}>
            Local logout
          </a>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="font-semibold">2. RP-initiated logout</div>
          <p className="mt-1 text-xs text-slate-600">
            Redirects to the IdP's <code>end_session_endpoint</code> with <code>post_logout_redirect_uri</code> (+ <code>logout_hint</code> for Entra). Ends the IdP session.
          </p>
          <a className={`btn-primary btn-sm mt-2 ${signedIn ? '' : 'pointer-events-none opacity-50'}`} href={`/oidc/${slug}/logout?mode=idp`}>
            Sign out everywhere
          </a>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <div className="font-semibold">3. Front-channel logout</div>
          <p className="mt-1 text-xs text-slate-600">
            When you sign out in <i>another</i> app, Entra loads this URL in a hidden iframe so the lab can clear its session. Register it as the app's Front-channel logout URL.
          </p>
          <div className="mono mt-1 break-all text-[11px] text-slate-500">{frontchannel}</div>
          <button
            type="button"
            className="btn-secondary btn-sm mt-2"
            onClick={() => {
              setFrame(true);
              setTimeout(() => {
                setFrame(false);
                onChange();
              }, 1500);
            }}
          >
            Simulate the IdP's iframe call
          </button>
          {frame && <iframe title="front-channel logout" src={frontchannel.replace(/^https?:\/\/[^/]+/, '')} className="hidden" />}
        </div>
      </div>
    </Card>
  );
}

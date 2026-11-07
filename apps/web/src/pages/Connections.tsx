import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useAction, useApi, type Connection, type FieldDef, type Provider, type State } from '../api.ts';
import { Alert, Badge, Card, CopyField, Empty, ErrorText, Field, Json, KV, PageHeader, PROTOCOL_TONE, Spinner } from '../components/ui.tsx';

export function Connections() {
  const [params, setParams] = useSearchParams();
  const state = useApi<State>('/api/state');
  const edit = params.get('edit');
  const isNew = params.get('new') === '1';
  const conns = state.data?.connections ?? [];
  const providers = state.data?.providers ?? [];
  const selected = edit ?? (isNew ? null : conns[0]?.slug ?? null);
  const open = (slug: string | null, fresh = false) => setParams(fresh ? { new: '1' } : slug ? { edit: slug } : {}, { replace: true });

  return (
    <div>
      <PageHeader
        title="Connections"
        subtitle="A connection is one IdP configuration for one protocol. Each connection shows the exact values to paste into the identity provider. Several connections per protocol are fine (e.g. a second Entra tenant, or Okta later)."
        actions={
          <button type="button" className="btn-primary" onClick={() => open(null, true)}>
            + New connection
          </button>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-4">
          <Card title="All connections" bodyClass="p-2">
            <ul>
              {conns.map((c) => (
                <li key={c.slug}>
                  <button
                    type="button"
                    onClick={() => open(c.slug)}
                    className={`w-full rounded-lg px-2 py-2 text-left ${selected === c.slug && !isNew ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{c.name}</span>
                      <Badge tone={PROTOCOL_TONE[c.protocol]}>{c.protocol}</Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      <span className="mono">{c.slug}</span>
                      {c.status.configured ? <span className="text-emerald-600">● ready</span> : <span className="text-amber-600">● needs setup</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <BootstrapCard onImported={() => void state.reload()} />
        </div>
        <div>
          {isNew ? (
            <NewConnection providers={providers} onCreated={(slug) => { void state.reload(); open(slug); }} />
          ) : selected ? (
            <ConnectionEditor key={selected} slug={selected} providers={providers} onChange={() => void state.reload()} onDeleted={() => { void state.reload(); open(null); }} />
          ) : (
            <Empty>No connections yet.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}

function NewConnection({ providers, onCreated }: { providers: Provider[]; onCreated: (slug: string) => void }) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('entra');
  const [protocol, setProtocol] = useState<'oidc' | 'saml'>('oidc');
  const a = useAction();
  return (
    <Card title="New connection">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Slug" help="Used in URLs: /oidc/<slug>/callback. Lowercase letters, digits and dashes.">
          <input className="input" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="entra-tenant2" />
        </Field>
        <Field label="Display name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Second Entra tenant" />
        </Field>
        <Field label="Identity provider">
          <select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Protocol">
          <select className="input" value={protocol} onChange={(e) => setProtocol(e.target.value as 'oidc' | 'saml')}>
            <option value="oidc">OpenID Connect / OAuth 2.0</option>
            <option value="saml">SAML 2.0</option>
          </select>
        </Field>
      </div>
      <p className="muted mt-2">{providers.find((p) => p.id === provider)?.description}</p>
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={a.busy || !slug}
          onClick={() =>
            void a.run(async () => {
              const config = protocol === 'saml' ? { spEntityId: `urn:trustbench:sp:${slug}` } : {};
              await api(`/api/connections/${slug}`, { method: 'PUT', body: { provider, protocol, name: name || slug, config } });
              onCreated(slug);
            })
          }
        >
          Create
        </button>
        <ErrorText error={a.error} />
      </div>
    </Card>
  );
}

function ConnectionEditor({ slug, providers, onChange, onDeleted }: { slug: string; providers: Provider[]; onChange: () => void; onDeleted: () => void }) {
  const detail = useApi<Connection>(`/api/connections/${slug}`);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('');
  const [config, setConfig] = useState<Record<string, any>>({});
  const [saved, setSaved] = useState(false);
  const a = useAction();

  useEffect(() => {
    if (!detail.data) return;
    setName(detail.data.name);
    setProvider(detail.data.provider);
    setConfig(detail.data.config);
  }, [detail.data]);

  if (detail.error) return <Alert tone="red">{detail.error}</Alert>;
  const c = detail.data;
  if (!c) return <Card><Spinner /> Loading…</Card>;
  const p = providers.find((x) => x.id === provider);
  const fields: FieldDef[] = (c.protocol === 'oidc' ? p?.oidc.fields : p?.saml.fields) ?? [];

  const save = () =>
    a.run(async () => {
      const r = await api<Connection>(`/api/connections/${slug}`, { method: 'PUT', body: { provider, protocol: c.protocol, name, config } });
      detail.setData(r);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      onChange();
    });

  return (
    <div className="space-y-4">
      <Card
        title={
          <span className="flex items-center gap-2">
            {c.name} <Badge tone={PROTOCOL_TONE[c.protocol]}>{c.protocol.toUpperCase()}</Badge>
            {c.status.configured ? <Badge tone="green">ready</Badge> : <Badge tone="amber">needs setup</Badge>}
          </span>
        }
        actions={
          <>
            <Link className="btn-secondary btn-sm" to={c.protocol === 'oidc' ? `/test/oidc?conn=${slug}` : `/test/saml?conn=${slug}`}>
              Open test page
            </Link>
            <button
              type="button"
              className="btn-ghost btn-sm text-rose-600"
              onClick={() => {
                if (confirm(`Delete connection "${c.name}" and its generated certificates?`)) void api(`/api/connections/${slug}`, { method: 'DELETE' }).then(onDeleted);
              }}
            >
              Delete
            </button>
          </>
        }
      >
        {!c.status.configured && (
          <div className="mb-3">
            <Alert tone="amber" title="Still missing">
              {c.status.missing.join(', ')}
            </Alert>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Display name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Identity provider" help={p?.description}>
            <select className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
              {providers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </Field>
          {fields.map((f) => (
            <FieldInput key={f.key} def={f} value={config[f.key]} onChange={(v) => setConfig({ ...config, [f.key]: v })} />
          ))}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={a.busy}>
            {a.busy && <Spinner />} Save
          </button>
          {saved && <span className="text-sm text-emerald-600">✓ Saved</span>}
          <ErrorText error={a.error} />
        </div>
      </Card>

      {c.setup && c.setup.length > 0 && (
        <Card title={`Register these values in ${p?.label ?? 'the IdP'}`}>
          <p className="muted mb-3">Copy each value into the place shown under it. Exact match matters: scheme, host, port, path and trailing slash.</p>
          <div className="grid gap-2 md:grid-cols-2">
            {c.setup.map((s) => (
              <CopyField key={s.label} label={s.label} value={s.value} where={s.where} href={s.kind === 'download' ? s.value : undefined} />
            ))}
          </div>
        </Card>
      )}

      {c.protocol === 'oidc' ? <OidcExtras slug={slug} /> : <SamlExtras slug={slug} onImported={() => { void detail.reload(); onChange(); }} />}
    </div>
  );
}

function FieldInput({ def, value, onChange }: { def: FieldDef; value: any; onChange: (v: any) => void }) {
  const label = (
    <>
      {def.label} {def.required && <span className="text-rose-500">*</span>}
    </>
  );
  const wide = def.type === 'textarea' ? 'md:col-span-2' : '';
  if (def.type === 'checkbox')
    return (
      <label className="flex items-start gap-2 text-sm md:col-span-1">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <span className="font-medium">{def.label}</span>
          {def.help && <span className="block text-xs text-slate-500">{def.help}</span>}
        </span>
      </label>
    );
  return (
    <div className={wide}>
      <Field label={label} help={def.help}>
        {def.type === 'select' ? (
          <select className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
            {def.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : def.type === 'textarea' ? (
          <textarea className="input mono h-28" value={value ?? ''} onChange={(e) => onChange(e.target.value)} placeholder={def.placeholder} />
        ) : (
          <input
            className="input"
            type={def.type === 'secret' ? 'password' : def.type === 'number' ? 'number' : 'text'}
            autoComplete="off"
            value={value ?? ''}
            placeholder={def.placeholder}
            onChange={(e) => onChange(def.type === 'number' ? Number(e.target.value) : e.target.value)}
          />
        )}
      </Field>
    </div>
  );
}

function OidcExtras({ slug }: { slug: string }) {
  const [test, setTest] = useState<any>();
  const cert = useApi<any>(`/api/connections/${slug}/client-cert`);
  const a = useAction();
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card
        title="Discovery test"
        actions={
          <button type="button" className="btn-secondary btn-sm" disabled={a.busy} onClick={() => void a.run(async () => setTest(await api(`/api/connections/${slug}/test`, { method: 'POST' })))}>
            {a.busy && <Spinner />} Fetch .well-known/openid-configuration
          </button>
        }
      >
        <ErrorText error={a.error} />
        {!test && !a.error && <p className="muted">Checks the tenant/issuer settings by downloading the IdP's OpenID metadata.</p>}
        {test && (
          <div className="space-y-2">
            <KV
              rows={[
                ['Discovery URL', <span className="mono">{test.discoveryUrl}</span>],
                ['Issuer', <span className="mono">{test.issuer}</span>],
                ['Issuer matches', test.issuerMatches ? <Badge tone="green">yes</Badge> : <Badge tone="red">no - expected {test.expectedIssuer}</Badge>],
                ['Authorize', <span className="mono">{test.endpoints.authorization}</span>],
                ['Token', <span className="mono">{test.endpoints.token}</span>],
                ['Logout', <span className="mono">{test.endpoints.end_session ?? '-'}</span>],
                ['JWKS', <span className="mono">{test.endpoints.jwks}</span>],
                ['Device code', <span className="mono">{test.endpoints.device_authorization ?? '-'}</span>],
              ]}
            />
            <details>
              <summary className="cursor-pointer text-sm text-slate-600">Supported values</summary>
              <Json value={test.supported} />
            </details>
          </div>
        )}
      </Card>
      <Card
        title="Client certificate (private_key_jwt)"
        actions={
          <>
            <a className="btn-secondary btn-sm" href={`/api/connections/${slug}/client-cert.pem`}>
              Download .cer
            </a>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                if (confirm('Generate a new client certificate? You must upload it to the app registration again.')) void api(`/api/connections/${slug}/client-cert/rotate`, { method: 'POST' }).then(() => cert.reload());
              }}
            >
              Rotate
            </button>
          </>
        }
      >
        <p className="muted mb-2">
          Certificates are stronger than client secrets. Upload this certificate under <i>Certificates &amp; secrets → Certificates</i>, then set Client authentication to "Certificate".
        </p>
        {cert.data && (
          <KV
            rows={[
              ['Thumbprint', <span className="mono">{cert.data.thumbprint}</span>],
              ['x5t', <span className="mono">{cert.data.x5t}</span>],
              ['Subject', cert.data.subject],
              ['Expires', new Date(cert.data.notAfter).toLocaleDateString()],
            ]}
          />
        )}
      </Card>
    </div>
  );
}

function SamlExtras({ slug, onImported }: { slug: string; onImported: () => void }) {
  const info = useApi<any>(`/api/saml/${slug}/sp-info`);
  const [url, setUrl] = useState('');
  const [xml, setXml] = useState('');
  const [result, setResult] = useState<any>();
  const a = useAction();
  useEffect(() => {
    if (info.data?.resolved?.metadataUrl && !url) setUrl(info.data.resolved.metadataUrl);
  }, [info.data, url]);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Import IdP metadata">
        <p className="muted mb-3">Fills the IdP SSO URL, logout URL, issuer and signing certificate(s) from the federation metadata. Re-import after an IdP certificate rollover.</p>
        <Field label="Metadata URL">
          <input className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://login.microsoftonline.com/<tenant>/federationmetadata/2007-06/federationmetadata.xml?appid=<app id>" />
        </Field>
        <div className="mt-2">
          <Field label="…or paste metadata XML">
            <textarea className="input mono h-20" value={xml} onChange={(e) => setXml(e.target.value)} />
          </Field>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                setResult(await api(`/api/saml/${slug}/import-metadata`, { body: { url, xml } }));
                onImported();
                void info.reload();
              })
            }
          >
            {a.busy && <Spinner />} Import
          </button>
          <ErrorText error={a.error} />
        </div>
        {result && (
          <div className="mt-3 space-y-1">
            <Alert tone="green" title={`Imported ${result.metadata.entityId}`} />
            <Json value={result.metadata} maxHeight="max-h-48" />
          </div>
        )}
      </Card>
      <Card title="Service provider (this lab)">
        {info.data && (
          <div className="space-y-2">
            <KV
              rows={[
                ['Entity ID', <span className="mono">{info.data.entityId}</span>],
                ['ACS', <span className="mono">{info.data.acs}</span>],
                ['SLO', <span className="mono">{info.data.slo}</span>],
                ['Signing cert', <span className="mono">{info.data.signing.thumbprint}</span>],
                ['Encryption cert', <span className="mono">{info.data.encryption.thumbprint}</span>],
              ]}
            />
            <div className="flex flex-wrap gap-2 pt-1">
              <a className="btn-secondary btn-sm" href={`/saml/${slug}/metadata?download=1`}>
                SP metadata XML
              </a>
              <a className="btn-secondary btn-sm" href={`/api/saml/${slug}/cert/signing`}>
                Signing cert
              </a>
              <a className="btn-secondary btn-sm" href={`/api/saml/${slug}/cert/encryption`}>
                Encryption cert (for token encryption)
              </a>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function BootstrapCard({ onImported }: { onImported: () => void }) {
  const b = useApi<any>('/api/admin/bootstrap');
  const a = useAction();
  const [msg, setMsg] = useState<string>();
  return (
    <Card title="Entra apps (bootstrap)" actions={<Link className="btn-secondary btn-sm" to="/entra">Entra ID admin</Link>}>
      {b.data?.present ? (
        <div className="space-y-2 text-sm">
          <p>
            Output found for tenant <span className="mono">{b.data.tenantId}</span> ({new Date(b.data.createdAt).toLocaleString()}).
          </p>
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                await api('/api/admin/bootstrap/import', { method: 'POST' });
                setMsg('Imported into the "entra" and "entra-saml" connections.');
                onImported();
              })
            }
          >
            Import into connections
          </button>
          {msg && <div className="text-emerald-700">{msg}</div>}
          <ErrorText error={a.error} />
        </div>
      ) : (
        <div className="space-y-2 text-sm text-slate-600">
          <p>
            Optional: let TrustBench create the Entra app registrations for you (tagged <code>trustbench</code>) from the <Link className="text-indigo-600 underline" to="/entra">Entra ID admin</Link> page: sign in as an admin, then <b>Set up everything</b>.
          </p>
          <p>Doing it by hand in the portal is the better learning exercise - the labs walk you through it.</p>
        </div>
      )}
    </Card>
  );
}

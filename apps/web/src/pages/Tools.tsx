import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { api, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, ErrorText, Field, Json, KV, PageHeader, Spinner, Tabs, Toggle } from '../components/ui.tsx';
import { ClaimsTable, TokenColored } from '../components/identity.tsx';

type Tab = 'jwt' | 'saml' | 'errors' | 'claims';

export function Tools() {
  const loc = useLocation();
  const initialJwt = (loc.state as { jwt?: string } | null)?.jwt ?? '';
  const [tab, setTab] = useState<Tab>('jwt');
  return (
    <div>
      <PageHeader title="Decoder tools" subtitle="Offline helpers for real-world troubleshooting. Everything is decoded by the lab server on your machine - nothing is sent to a third-party website." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'jwt', label: 'JWT decoder / validator' },
          { id: 'saml', label: 'SAML message decoder' },
          { id: 'errors', label: 'Error code lookup' },
          { id: 'claims', label: 'Claim reference' },
        ]}
      />
      {tab === 'jwt' && <JwtTool initial={initialJwt} />}
      {tab === 'saml' && <SamlTool />}
      {tab === 'errors' && <ErrorLookup />}
      {tab === 'claims' && <ClaimReference />}
    </div>
  );
}

function JwtTool({ initial }: { initial: string }) {
  const [token, setToken] = useState(initial);
  const [validate, setValidate] = useState(false);
  const [jwksUri, setJwksUri] = useState('');
  const [audience, setAudience] = useState('');
  const [out, setOut] = useState<any>();
  const a = useAction();
  const go = () => a.run(async () => setOut(await api('/api/tools/jwt', { body: { token: token.trim(), validate, jwksUri, audience } })));
  useEffect(() => {
    if (initial) void go();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Token">
        <textarea className="input mono h-40" value={token} onChange={(e) => setToken(e.target.value)} placeholder="eyJ0eXAiOiJKV1QiLCJhbGciOi…" />
        <div className="mt-3 space-y-2">
          <Toggle checked={validate} onChange={setValidate} label="Validate the signature against the issuer's JWKS" help="Entra keys are discovered from the iss claim; otherwise give a JWKS URI." />
          {validate && (
            <div className="grid gap-2 md:grid-cols-2">
              <Field label="JWKS URI (optional)">
                <input className="input mono" value={jwksUri} onChange={(e) => setJwksUri(e.target.value)} />
              </Field>
              <Field label="Expected audience (optional)">
                <input className="input mono" value={audience} onChange={(e) => setAudience(e.target.value)} />
              </Field>
            </div>
          )}
          <button type="button" className="btn-primary btn-sm" disabled={a.busy || !token.trim()} onClick={() => void go()}>
            {a.busy && <Spinner />} Decode
          </button>
          <ErrorText error={a.error} />
          {token.includes('.') && <TokenColored token={token.trim()} />}
        </div>
      </Card>
      <div className="space-y-4">
        {out && (
          <>
            {out.validation && (
              <Alert tone={out.validation.valid ? 'green' : 'red'} title={out.validation.valid ? 'Signature valid' : 'Not valid'}>
                {out.validation.error}
                {out.validation.jwksUri && <div className="mono mt-1 text-xs">JWKS: {out.validation.jwksUri}</div>}
              </Alert>
            )}
            {out.notes?.length > 0 && (
              <Card title="What this token is">
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {out.notes.map((n: string) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </Card>
            )}
            <Card title="Header">
              <Json value={out.header} maxHeight="max-h-48" />
            </Card>
            <Card title="Claims">
              <ClaimsTable claims={out.explained} />
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

function SamlTool() {
  const [input, setInput] = useState('');
  const [out, setOut] = useState<any>();
  const a = useAction();
  const insp = out?.inspection;
  const as = insp?.assertion;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="SAML message">
        <p className="muted mb-2">Paste a base64 SAMLResponse (POST binding), a full redirect URL / query string with SAMLRequest= (deflated), or raw XML.</p>
        <textarea className="input mono h-56" value={input} onChange={(e) => setInput(e.target.value)} placeholder="PHNhbWxwOlJlc3BvbnNlIHhtbG5zOnNhbWxwPS…" />
        <button type="button" className="btn-primary btn-sm mt-3" disabled={a.busy || !input.trim()} onClick={() => void a.run(async () => setOut(await api('/api/tools/saml', { body: { input } })))}>
          {a.busy && <Spinner />} Decode
        </button>
        <div className="mt-2">
          <ErrorText error={a.error} />
        </div>
      </Card>
      {insp && (
        <div className="space-y-4">
          <Card title={<span className="flex items-center gap-2">{insp.type} <Badge tone="violet">{out.binding}</Badge></span>}>
            <KV
              rows={[
                ['ID', <span className="mono">{insp.id}</span>],
                ['Issuer', <span className="mono">{insp.issuer}</span>],
                ['Destination', <span className="mono">{insp.destination}</span>],
                ['InResponseTo', <span className="mono">{insp.inResponseTo}</span>],
                ['IssueInstant', insp.issueInstant],
                ...(insp.acsUrl ? [['ACS URL', <span className="mono">{insp.acsUrl}</span>] as [string, ReactNode]] : []),
                ...(insp.nameIdPolicy ? [['NameIDPolicy', <span className="mono">{insp.nameIdPolicy.format}</span>] as [string, ReactNode]] : []),
                ...(insp.requestedAuthnContext ? [['RequestedAuthnContext', <span className="mono">{insp.requestedAuthnContext.classRefs.join(', ')}</span>] as [string, ReactNode]] : []),
                ...(insp.status ? [['Status', <span className="mono">{insp.status.code}{insp.status.subCode ? ` / ${insp.status.subCode}` : ''} {insp.status.message ?? ''}</span>] as [string, ReactNode]] : []),
                ...(out.relayState ? [['RelayState', <span className="mono">{out.relayState}</span>] as [string, ReactNode]] : []),
              ]}
            />
          </Card>
          {as && (
            <Card title="Assertion">
              <KV
                rows={[
                  ['NameID', <span className="mono">{as.subject?.nameId}</span>],
                  ['Format', <span className="mono">{as.subject?.format}</span>],
                  ['Audience', <span className="mono">{(as.conditions?.audiences ?? []).join(', ')}</span>],
                  ['Valid', `${as.conditions?.notBefore ?? '?'} → ${as.conditions?.notOnOrAfter ?? '?'}`],
                  ['Recipient', <span className="mono">{as.subject?.confirmation?.recipient}</span>],
                  ['Signed', as.signature?.signed ? 'yes' : 'no'],
                ]}
              />
              <table className="tbl mt-3">
                <tbody>
                  {(as.attributes ?? []).map((x: any) => (
                    <tr key={x.name}>
                      <td className="mono break-all">{x.name}</td>
                      <td className="mono break-all">{x.values.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          {insp.encryptedAssertion && <Alert tone="amber">The assertion is encrypted - only the SP's private key can decrypt it (the lab decrypts its own at the ACS).</Alert>}
          <Card title="Pretty XML">
            <Json value={insp.prettyXml} maxHeight="max-h-[480px]" />
          </Card>
        </div>
      )}
    </div>
  );
}

function ErrorLookup() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const list = useApi<Array<{ code: string; title: string; cause: string; fix: string; tags: string[] }>>(`/api/tools/errors?q=${encodeURIComponent(query)}`);
  useEffect(() => {
    const t = setTimeout(() => setQuery(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <Card title="AADSTS and Kerberos errors">
      <input className="input mb-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder="AADSTS50011, 50105, KRB_AP_ERR_SKEW, 'reply url', 'clock'…" autoFocus />
      <div className="space-y-2">
        {(list.data ?? []).map((e) => (
          <div key={e.code} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono font-bold text-slate-900">{e.code}</span>
              <span className="font-semibold">{e.title}</span>
              {e.tags.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
            <div className="mt-1 text-sm text-slate-700">
              <b>Cause:</b> {e.cause}
            </div>
            <div className="mt-0.5 text-sm text-slate-700">
              <b>Fix:</b> {e.fix}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function ClaimReference() {
  const claims = useApi<Record<string, string>>('/api/tools/claims');
  return (
    <Card title="Claims and SAML attributes">
      <table className="tbl">
        <tbody>
          {Object.entries(claims.data ?? {}).map(([k, v]) => (
            <tr key={k}>
              <td className="mono w-72 break-all font-semibold">{k}</td>
              <td className="text-sm">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}


import { useState } from 'react';
import { Link } from 'react-router';
import { qs, useApi, type Identity } from '../api.ts';
import { Alert, Badge, Card, CheckList, CopyField, Field, Json, KV, PageHeader, RoleChips, Tabs, Toggle } from '../components/ui.tsx';
import { StatusBanner } from '../components/StatusBanner.tsx';
import { TracePanel, useTraceEffect } from '../components/trace.tsx';
import { ConnectionPicker, DrillsCard, NotConfigured, useConnection } from '../components/identity.tsx';

const NAMEID_FORMATS = [
  ['', '(none - IdP decides)'],
  ['urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', 'emailAddress'],
  ['urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', 'persistent'],
  ['urn:oasis:names:tc:SAML:2.0:nameid-format:transient', 'transient'],
  ['urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified', 'unspecified'],
];

const shortAlg = (u?: string) => (u ? u.replace(/^.*[#/]/, '') : '-');

export function SamlTest() {
  const { conn, list, select } = useConnection('saml');
  const session = useApi<{ identities: Identity[] }>('/api/session');
  useTraceEffect((e) => e.protocol === 'saml', () => void session.reload());
  const identity = conn ? session.data?.identities.find((i) => i.key === `saml:${conn.slug}`) : undefined;

  return (
    <div>
      <StatusBanner />
      <PageHeader
        title="SAML 2.0"
        subtitle="The SP (this lab) sends an AuthnRequest through the browser (HTTP-Redirect), the IdP POSTs a signed SAMLResponse back to the ACS. Everything the SP validates is shown as a checklist."
        actions={conn && <ConnectionPicker list={list} conn={conn} select={select} />}
      />
      {!conn ? (
        <Alert tone="amber">No SAML connection exists. Create one on the Connections page.</Alert>
      ) : (
        <div className="space-y-4">
          <NotConfigured conn={conn} />
          <div className="grid gap-4 xl:grid-cols-3">
            <div className="space-y-4 xl:col-span-2">
              <SignInCard slug={conn.slug} disabled={!conn.status.configured} idpInitiated={!!conn.config.allowIdpInitiated} />
              {identity?.saml ? <AssertionCard identity={identity} /> : <Card title="Session"><p className="muted">Not signed in with this connection.</p></Card>}
              <Card title="Logout">
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="font-semibold">Local logout</div>
                    <p className="mt-1 text-xs text-slate-600">Clears the lab session only. The IdP session stays, so the next SP-initiated login is silent.</p>
                    <a className={`btn-secondary btn-sm mt-2 ${identity ? '' : 'pointer-events-none opacity-50'}`} href={`/saml/${conn.slug}/logout?mode=local`}>
                      Local logout
                    </a>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="font-semibold">Single logout (SLO)</div>
                    <p className="mt-1 text-xs text-slate-600">
                      Sends a signed LogoutRequest (NameID + SessionIndex) to the IdP. The IdP answers with a LogoutResponse at <code>/saml/{conn.slug}/slo</code>.
                    </p>
                    <a className={`btn-primary btn-sm mt-2 ${identity ? '' : 'pointer-events-none opacity-50'}`} href={`/saml/${conn.slug}/logout?mode=idp`}>
                      Single logout
                    </a>
                  </div>
                </div>
              </Card>
            </div>
            <div className="space-y-4">
              <Card title="Values for the IdP">
                <div className="space-y-2">
                  <CopyField label="Identifier (Entity ID)" value={conn.endpoints.entityId ?? ''} />
                  <CopyField label="Reply URL (ACS)" value={conn.endpoints.acs ?? ''} />
                  <CopyField label="Sign on URL" value={conn.endpoints.login ?? ''} />
                  <CopyField label="Logout URL" value={conn.endpoints.slo ?? ''} />
                  <a className="btn-secondary btn-sm" href={`/saml/${conn.slug}/metadata?download=1`}>
                    Download SP metadata
                  </a>
                </div>
              </Card>
              <DrillsCard slug={conn.slug} protocol="saml" />
              <Card title="Check access with your roles">
                <div className="flex flex-wrap gap-2">
                  {['viewer', 'editor', 'admin'].map((r) => (
                    <a key={r} className="btn-secondary btn-sm" href={`/protected/${r}?identity=saml:${conn.slug}`} target="_blank" rel="noreferrer">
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
          <TracePanel protocol={['saml', 'rbac']} connection={conn.slug} />
        </div>
      )}
    </div>
  );
}

function SignInCard({ slug, disabled, idpInitiated }: { slug: string; disabled: boolean; idpInitiated: boolean }) {
  const [forceAuthn, setForceAuthn] = useState(false);
  const [passive, setPassive] = useState(false);
  const [nameIdFormat, setNameIdFormat] = useState('');
  const [relayState, setRelayState] = useState('');
  const url = `/saml/${slug}/login${qs({ forceAuthn, passive, nameIdFormat, relayState })}`;
  return (
    <Card title="SP-initiated sign-in">
      <div className="grid gap-3 md:grid-cols-2">
        <Toggle checked={forceAuthn} onChange={setForceAuthn} label="ForceAuthn" help="Ask the IdP to re-authenticate even with an existing session." />
        <Toggle checked={passive} onChange={setPassive} label="IsPassive" help="No UI allowed - fails with NoPassive if the user has no session." />
        <Field label="NameIDPolicy Format">
          <select className="input" value={nameIdFormat} onChange={(e) => setNameIdFormat(e.target.value)}>
            {NAMEID_FORMATS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="RelayState (where to land afterwards)" help="Relative path only, e.g. /rbac">
          <input className="input" value={relayState} onChange={(e) => setRelayState(e.target.value)} placeholder="/test/saml" />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a className={`btn-primary ${disabled ? 'pointer-events-none opacity-50' : ''}`} href={url}>
          Sign in with SAML
        </a>
        <span className="mono break-all text-slate-500">{url}</span>
      </div>
      <div className="mt-3">
        <Alert tone={idpInitiated ? 'blue' : 'amber'} title="IdP-initiated SSO">
          {idpInitiated
            ? 'Allowed: start from the IdP (Entra "Test" button on the SAML page, or My Apps). The response then has no InResponseTo.'
            : 'Currently rejected. Turn on "Allow IdP-initiated SSO" on the connection to accept unsolicited responses (a deliberate risk trade-off).'}
        </Alert>
      </div>
    </Card>
  );
}

function AssertionCard({ identity }: { identity: Identity }) {
  const [tab, setTab] = useState<'checks' | 'attributes' | 'details' | 'xml'>('checks');
  const s = identity.saml!;
  const insp = s.inspection ?? {};
  const as = insp.assertion ?? {};
  const fails = (s.checks ?? []).filter((c) => c.status === 'fail').length;
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Signed in as {identity.name ?? identity.subject}
          <Badge tone={s.idpInitiated ? 'amber' : 'green'}>{s.idpInitiated ? 'IdP-initiated' : 'SP-initiated'}</Badge>
          {insp.decryptedAssertion && <Badge tone="violet">encrypted assertion</Badge>}
        </span>
      }
    >
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'checks', label: <>Validation checks {fails > 0 && <Badge tone="red">{fails}</Badge>}</> },
          { id: 'attributes', label: 'Attributes / claims' },
          { id: 'details', label: 'Subject, conditions, signature' },
          { id: 'xml', label: 'XML' },
        ]}
      />
      {tab === 'checks' && <CheckList checks={s.checks ?? []} />}
      {tab === 'attributes' && (
        <div className="space-y-3">
          <KV
            rows={[
              ['NameID', <span className="mono">{s.nameID}</span>],
              ['Format', <span className="mono">{s.nameIDFormat}</span>],
              ['Roles', <RoleChips roles={identity.roles} empty="none - assign an app role, or add a role claim" />],
              ['Groups', identity.groups.length ? <span className="mono">{identity.groups.join(', ')}</span> : <span className="text-xs text-slate-400">none</span>],
            ]}
          />
          <table className="tbl">
            <thead>
              <tr>
                <th>Attribute name</th>
                <th>Value(s)</th>
              </tr>
            </thead>
            <tbody>
              {(as.attributes ?? []).map((a: any) => (
                <tr key={a.name}>
                  <td className="mono break-all">
                    {a.name}
                    {a.friendlyName && <div className="text-slate-500">{a.friendlyName}</div>}
                  </td>
                  <td className="mono break-all">{a.values.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'details' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="label">Response</div>
            <KV
              rows={[
                ['Issuer', <span className="mono">{insp.issuer}</span>],
                ['Destination', <span className="mono">{insp.destination}</span>],
                ['InResponseTo', <span className="mono">{insp.inResponseTo ?? '(none - unsolicited)'}</span>],
                ['Status', <span className="mono">{shortAlg(insp.status?.code)}</span>],
                ['Response signed', insp.signature?.signed ? <Badge tone="green">yes · {shortAlg(insp.signature.signatureAlgorithm)}</Badge> : <Badge tone="slate">no</Badge>],
              ]}
            />
          </div>
          <div>
            <div className="label">Assertion</div>
            <KV
              rows={[
                ['Assertion signed', as.signature?.signed ? <Badge tone="green">yes · {shortAlg(as.signature.signatureAlgorithm)}</Badge> : <Badge tone="slate">no</Badge>],
                ['Digest', shortAlg(as.signature?.digestAlgorithm ?? insp.signature?.digestAlgorithm)],
                ['Audience', <span className="mono">{(as.conditions?.audiences ?? []).join(', ')}</span>],
                ['NotBefore', as.conditions?.notBefore],
                ['NotOnOrAfter', as.conditions?.notOnOrAfter],
                ['Recipient', <span className="mono">{as.subject?.confirmation?.recipient}</span>],
                ['AuthnContext', <span className="mono">{shortAlg(as.authn?.authnContextClassRef)}</span>],
                ['SessionIndex', <span className="mono">{as.authn?.sessionIndex}</span>],
              ]}
            />
          </div>
          {(insp.signature?.embeddedCertificates ?? as.signature?.embeddedCertificates ?? []).length > 0 && (
            <div className="md:col-span-2">
              <div className="label">Signing certificate in the response</div>
              <Json value={insp.signature?.embeddedCertificates ?? as.signature?.embeddedCertificates} maxHeight="max-h-40" />
            </div>
          )}
        </div>
      )}
      {tab === 'xml' && (
        <div className="space-y-2">
          <Json value={insp.prettyXml ?? s.responseXml ?? '(not stored)'} maxHeight="max-h-[520px]" />
          <Link className="text-sm text-indigo-600 underline" to="/tools">
            Decode other SAML messages in the tools →
          </Link>
        </div>
      )}
    </Card>
  );
}

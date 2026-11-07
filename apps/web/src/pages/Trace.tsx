import { useState } from 'react';
import { api } from '../api.ts';
import { Card, PageHeader } from '../components/ui.tsx';
import { TraceList, useTrace } from '../components/trace.tsx';

const PROTOCOLS = ['oidc', 'oauth2', 'saml', 'kerberos', 'scim', 'rbac', 'admin'];

export function TracePage() {
  const { events, connected, clearLocal } = useTrace();
  const [protocol, setProtocol] = useState('');
  const [level, setLevel] = useState('');
  const [q, setQ] = useState('');
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState(events);

  const source = paused ? frozen : events;
  const list = source
    .filter((e) => (!protocol || e.protocol === protocol) && (!level || e.level === level) && (!q || `${e.step} ${e.summary} ${e.connection ?? ''} ${JSON.stringify(e.payload ?? '')}`.toLowerCase().includes(q.toLowerCase())))
    .slice()
    .reverse();

  return (
    <div>
      <PageHeader
        title="Protocol trace"
        subtitle="Every redirect, token response, assertion, ticket and provisioning call, in order. Click an event to see the full payload and the explanation of any error. Export is redacted (no tokens, secrets or passwords)."
        actions={
          <>
            <a className="btn-secondary" href="/api/trace/export">
              Export (redacted JSON)
            </a>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                if (confirm('Clear the whole trace?')) void api('/api/trace', { method: 'DELETE' }).then(clearLocal);
              }}
            >
              Clear
            </button>
          </>
        }
      />
      <Card
        title={
          <span className="flex items-center gap-2">
            {list.length} events
            <span className={`h-2 w-2 rounded-full ${connected && !paused ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            <span className="text-xs font-normal text-slate-500">{paused ? 'paused' : 'live'}</span>
          </span>
        }
        actions={
          <>
            <select className="input w-auto" value={protocol} onChange={(e) => setProtocol(e.target.value)}>
              <option value="">all protocols</option>
              {PROTOCOLS.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            <select className="input w-auto" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">all levels</option>
              <option>info</option>
              <option>success</option>
              <option>warn</option>
              <option>error</option>
            </select>
            <input className="input w-56" placeholder="search (AADSTS50011, nonce…)" value={q} onChange={(e) => setQ(e.target.value)} />
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => {
                setFrozen(events);
                setPaused(!paused);
              }}
            >
              {paused ? 'Resume' : 'Pause'}
            </button>
          </>
        }
        bodyClass="px-3 py-2"
      >
        <TraceList events={list} />
      </Card>
    </div>
  );
}

// Shows the outcome of a redirect-based flow (?status=...&event=...) with the decoded error, if any.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, type TraceEvent } from '../api.ts';
import { Alert } from './ui.tsx';
import { EventDetail } from './trace.tsx';

const MESSAGES: Record<string, { tone: 'green' | 'blue' | 'amber' | 'red'; title: string; body?: string }> = {
  'signed-in': { tone: 'green', title: 'Signed in', body: 'The response was validated and a lab session was created. Inspect the tokens / assertion below.' },
  'logged-out-local': {
    tone: 'amber',
    title: 'Local logout done',
    body: 'The lab forgot you, but the IdP session cookie is still alive. Click "Sign in" again: you will most likely get in without a password prompt. That is single sign-on - and why "logout" has several meanings.',
  },
  'logged-out-idp': { tone: 'green', title: 'Signed out at the identity provider', body: 'The IdP ended its session and sent you back. The next sign-in will ask for credentials again.' },
  reset: { tone: 'green', title: 'Lab reset complete', body: 'All test sessions, traces, SCIM data and progress were cleared.' },
};

export function StatusBanner() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status');
  const eventId = params.get('event');
  const [event, setEvent] = useState<TraceEvent>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setEvent(undefined);
    if (eventId) api<TraceEvent>(`/api/trace/${eventId}`).then(setEvent).catch(() => undefined);
  }, [eventId]);

  if (!status) return null;
  const dismiss = () => {
    const p = new URLSearchParams(params);
    p.delete('status');
    p.delete('event');
    setParams(p, { replace: true });
  };

  const known = MESSAGES[status];
  return (
    <div className="mb-4">
      {status === 'error' ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-rose-900">The flow failed</div>
              <div className="mt-0.5 text-sm text-rose-900">{event?.summary ?? 'Loading the error details…'}</div>
            </div>
            <div className="flex gap-1">
              <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(!open)}>
                {open ? 'Hide' : 'Show'} details
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={dismiss}>
                ✕
              </button>
            </div>
          </div>
          {event && <div className="mt-3">{open ? <EventDetail event={event} /> : <ExplanationOnly event={event} />}</div>}
        </div>
      ) : (
        <div className="relative">
          <Alert tone={known?.tone ?? 'blue'} title={known?.title ?? status}>
            {known?.body}
          </Alert>
          <button type="button" className="btn-ghost btn-sm absolute right-1 top-1" onClick={dismiss}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

function ExplanationOnly({ event }: { event: TraceEvent }) {
  const p = event.payload ?? {};
  const ex = p.explanation;
  if (ex && typeof ex === 'object' && ex.code)
    return (
      <div className="text-sm text-rose-900">
        <div className="font-semibold">
          {ex.code}: {ex.title}
        </div>
        <div>
          <b>Cause:</b> {ex.cause}
        </div>
        <div>
          <b>Fix:</b> {ex.fix}
        </div>
      </div>
    );
  if (typeof ex === 'string') return <div className="text-sm text-rose-900"><b>Why:</b> {ex}</div>;
  if (p.hint) return <div className="text-sm text-rose-900"><b>Hint:</b> {String(p.hint)}</div>;
  if (p.error_description) return <div className="mono text-rose-900">{String(p.error_description)}</div>;
  return null;
}

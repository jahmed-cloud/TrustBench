// Live protocol trace: one SSE connection for the whole app, shared through context.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, fmtTime, type TraceEvent } from '../api.ts';
import { Badge, Empty, Json, PROTOCOL_TONE } from './ui.tsx';

type Ctx = { events: TraceEvent[]; connected: boolean; clearLocal: () => void; lastId: number };
const TraceCtx = createContext<Ctx>({ events: [], connected: false, clearLocal: () => undefined, lastId: 0 });

export function TraceProvider({ children }: { children: ReactNode }) {
  const [events, setEvents] = useState<TraceEvent[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<TraceEvent[]>('/api/trace?limit=500')
      .then((list) => !cancelled && setEvents((cur) => merge(list, cur)))
      .catch(() => undefined);
    const es = new EventSource('/api/trace-stream');
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (m) => {
      try {
        const e = JSON.parse(m.data) as TraceEvent;
        setEvents((cur) => merge([e], cur));
      } catch {
        /* ignore */
      }
    };
    return () => {
      cancelled = true;
      es.close();
    };
  }, []);

  const clearLocal = useCallback(() => setEvents([]), []);
  const lastId = events.length ? events[events.length - 1]!.id : 0;
  const value = useMemo(() => ({ events, connected, clearLocal, lastId }), [events, connected, clearLocal, lastId]);
  return <TraceCtx.Provider value={value}>{children}</TraceCtx.Provider>;
}

function merge(incoming: TraceEvent[], cur: TraceEvent[]) {
  const map = new Map(cur.map((e) => [e.id, e]));
  for (const e of incoming) map.set(e.id, e);
  return [...map.values()].sort((a, b) => a.id - b.id).slice(-1500);
}

export const useTrace = () => useContext(TraceCtx);

/** Calls `fn` whenever a new trace event matching the filter arrives (used to auto-refresh pages). */
export function useTraceEffect(filter: (e: TraceEvent) => boolean, fn: () => void) {
  const { events } = useTrace();
  const seen = useRef<number | null>(null);
  const lastId = events.length ? events[events.length - 1]!.id : 0;
  useEffect(() => {
    if (seen.current === null) {
      seen.current = lastId;
      return;
    }
    if (lastId <= seen.current) return;
    const since = seen.current;
    seen.current = lastId;
    if (events.some((e) => e.id > since && filter(e))) fn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId]);
}

const LEVEL: Record<TraceEvent['level'], string> = {
  info: 'bg-slate-400',
  success: 'bg-emerald-500',
  warn: 'bg-amber-500',
  error: 'bg-rose-500',
};

export function TraceList({ events, empty = 'No events yet - run a flow and watch it appear here live.', initiallyOpen }: { events: TraceEvent[]; empty?: string; initiallyOpen?: number }) {
  const [open, setOpen] = useState<number | null>(initiallyOpen ?? null);
  if (!events.length) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-slate-100">
      {events.map((e) => (
        <li key={e.id}>
          <button type="button" className="flex w-full items-start gap-2 px-1 py-1.5 text-left hover:bg-slate-50" onClick={() => setOpen(open === e.id ? null : e.id)}>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${LEVEL[e.level]}`} />
            <span className="mono w-16 shrink-0 pt-0.5 text-slate-400">{fmtTime(e.ts)}</span>
            <span className="w-16 shrink-0">
              <Badge tone={PROTOCOL_TONE[e.protocol] ?? 'slate'}>{e.protocol}</Badge>
            </span>
            <span className="min-w-0 flex-1">
              <span className="mono mr-2 text-slate-500">
                {e.direction === 'out' ? '→' : e.direction === 'in' ? '←' : '·'} {e.step}
              </span>
              <span className={`text-sm ${e.level === 'error' ? 'text-rose-700' : e.level === 'warn' ? 'text-amber-800' : 'text-slate-800'}`}>{e.summary}</span>
            </span>
          </button>
          {open === e.id && (
            <div className="mb-2 ml-6 mt-1">
              <EventDetail event={e} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TracePanel({ protocol, connection, limit = 40, title = 'Live protocol trace', className = '' }: { protocol?: string | string[]; connection?: string; limit?: number; title?: string; className?: string }) {
  const { events, connected } = useTrace();
  const protos = protocol ? (Array.isArray(protocol) ? protocol : [protocol]) : undefined;
  const list = events
    .filter((e) => (!protos || protos.includes(e.protocol)) && (!connection || !e.connection || e.connection === connection))
    .slice(-limit)
    .reverse();
  return (
    <section className={`card ${className}`}>
      <div className="card-h">
        <h2 className="h2">{title}</h2>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} /> {connected ? 'live' : 'connecting…'}
          <Link className="btn-ghost btn-sm" to="/trace">
            Full trace
          </Link>
        </div>
      </div>
      <div className="max-h-[480px] overflow-auto px-3 py-2">
        <TraceList events={list} />
      </div>
    </section>
  );
}

/** Pulls well-known explanation fields out of a trace payload (AADSTS entries, SAML hints, failed checks). */
export function EventExplanation({ payload }: { payload: any }) {
  if (!payload || typeof payload !== 'object') return null;
  const ex = payload.explanation;
  const items: ReactNode[] = [];
  if (ex && typeof ex === 'object' && ex.code) {
    items.push(
      <div key="aadsts" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm">
        <div className="font-semibold text-rose-900">
          {ex.code}: {ex.title}
        </div>
        <div className="mt-1 text-rose-900">
          <b>Cause:</b> {ex.cause}
        </div>
        <div className="mt-1 text-rose-900">
          <b>Fix:</b> {ex.fix}
        </div>
      </div>,
    );
  } else if (typeof ex === 'string') {
    items.push(
      <div key="ex" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <b>Why:</b> {ex}
      </div>,
    );
  }
  if (payload.error_description) items.push(<div key="desc" className="mono rounded bg-slate-100 p-2 text-slate-700">{String(payload.error_description)}</div>);
  if (payload.hint) items.push(<div key="hint" className="text-sm text-slate-700"><b>Hint:</b> {String(payload.hint)}</div>);
  if (Array.isArray(payload.failedChecks) && payload.failedChecks.length)
    items.push(
      <ul key="fc" className="list-disc pl-5 text-sm text-rose-800">
        {payload.failedChecks.map((c: any) => (
          <li key={c.id}>
            <b>{c.label}:</b> {c.detail}
          </li>
        ))}
      </ul>,
    );
  if (Array.isArray(payload.explanations))
    for (const k of payload.explanations) items.push(<KrbExplanation key={k.code} entry={k} />);
  return items.length ? <div className="space-y-2">{items}</div> : null;
}

export function KrbExplanation({ entry }: { entry: { code: string; title: string; cause: string; fix: string } }) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <div className="font-semibold">
        {entry.code}: {entry.title}
      </div>
      <div className="mt-1">
        <b>Cause:</b> {entry.cause}
      </div>
      <div className="mt-1">
        <b>Fix:</b> {entry.fix}
      </div>
    </div>
  );
}

export function EventDetail({ event }: { event: TraceEvent }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-xs text-slate-500">
        <span>#{event.id}</span>
        <span>{new Date(event.ts).toLocaleString()}</span>
        {event.connection && <span>connection: {event.connection}</span>}
        {event.correlationId && <span className="mono">corr: {event.correlationId.slice(0, 24)}</span>}
        {(event.level === 'error' || event.level === 'warn') && (
          <Link className="font-medium text-indigo-600 underline" to={`/debug?event=${event.id}`}>
            Debug this →
          </Link>
        )}
      </div>
      <EventExplanation payload={event.payload} />
      {event.payload !== undefined && event.payload !== null && <Json value={event.payload} maxHeight="max-h-[420px]" />}
    </div>
  );
}

// Protocol trace: every step of every flow is recorded here, stored in SQLite and streamed to the UI (SSE).
import { getDb, nowIso } from './db.ts';

export type TraceLevel = 'info' | 'success' | 'warn' | 'error';
export type TraceEvent = {
  id: number;
  ts: string;
  correlationId?: string | null;
  connection?: string | null;
  protocol: string;
  step: string;
  direction?: string | null;
  level: TraceLevel;
  summary: string;
  payload?: unknown;
};

type Listener = (e: TraceEvent) => void;
const listeners = new Set<Listener>();
let inserts = 0;
const MAX_EVENTS = 3000;

export function trace(e: Omit<TraceEvent, 'id' | 'ts' | 'level'> & { level?: TraceLevel }): TraceEvent {
  const ts = nowIso();
  const level = e.level ?? 'info';
  const payload = e.payload === undefined ? null : JSON.stringify(e.payload, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  const res = getDb()
    .prepare(
      'INSERT INTO trace_events (ts, correlation_id, connection, protocol, step, direction, level, summary, payload) VALUES (?,?,?,?,?,?,?,?,?)',
    )
    .run(ts, e.correlationId ?? null, e.connection ?? null, e.protocol, e.step, e.direction ?? null, level, e.summary.slice(0, 1000), payload);
  const event: TraceEvent = { ...e, id: Number(res.lastInsertRowid), ts, level };
  if (++inserts % 100 === 0) {
    getDb().prepare('DELETE FROM trace_events WHERE id <= (SELECT MAX(id) FROM trace_events) - ?').run(MAX_EVENTS);
  }
  for (const l of listeners) {
    try {
      l(event);
    } catch {
      /* ignore broken listener */
    }
  }
  return event;
}

type Row = {
  id: number; ts: string; correlation_id: string | null; connection: string | null; protocol: string;
  step: string; direction: string | null; level: TraceLevel; summary: string; payload: string | null;
};

function fromRow(r: Row): TraceEvent {
  return {
    id: r.id, ts: r.ts, correlationId: r.correlation_id, connection: r.connection, protocol: r.protocol,
    step: r.step, direction: r.direction, level: r.level, summary: r.summary,
    payload: r.payload ? JSON.parse(r.payload) : undefined,
  };
}

export function listTrace(opts: { protocol?: string; connection?: string; sinceId?: number; limit?: number; step?: string } = {}): TraceEvent[] {
  const where: string[] = [];
  const args: Array<string | number> = [];
  if (opts.protocol) (where.push('protocol = ?'), args.push(opts.protocol));
  if (opts.connection) (where.push('connection = ?'), args.push(opts.connection));
  if (opts.sinceId) (where.push('id > ?'), args.push(opts.sinceId));
  if (opts.step) (where.push('step LIKE ?'), args.push(`${opts.step}%`));
  const sql = `SELECT * FROM trace_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  args.push(Math.min(opts.limit ?? 200, 2000));
  return (getDb().prepare(sql).all(...args) as Row[]).map(fromRow).reverse();
}

export function clearTrace() {
  getDb().exec('DELETE FROM trace_events');
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

const SECRET_KEY = /(secret|password|token|assertion|code_verifier|samlresponse|samlrequest|authorization|cookie|private|key_pem|refresh)/i;

/** Redacts secrets for export: keeps the first/last characters so values can still be correlated. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[depth]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k) && typeof v === 'string' && v.length > 0) {
        out[k] = v.length > 12 ? `${v.slice(0, 4)}…[redacted ${v.length} chars]…${v.slice(-4)}` : '[redacted]';
      } else out[k] = redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/.test(value)) return `${value.slice(0, 10)}…[jwt redacted]`;
  return value;
}

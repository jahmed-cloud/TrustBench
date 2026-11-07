// Progress of the Entra admin background jobs (setup, repair, teardown, rebuild, reset everything).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtTime } from '../api.ts';
import { Alert, Badge, Spinner } from './ui.tsx';

export type JobStep = { id: string; label: string; status: 'pending' | 'running' | 'done' | 'warning' | 'skipped' | 'failed'; detail?: string };
export type Job = { id: string; kind: string; state: 'running' | 'done' | 'failed'; steps: JobStep[]; startedAt: string; finishedAt?: string; error?: string; result?: any };

const KIND: Record<string, string> = { setup: 'Set up everything', repair: 'Repair', teardown: 'Delete everything in Entra', rebuild: 'Rebuild', everything: 'Reset everything, including Entra' };
const GROUP: Record<string, string> = { teardown: 'Delete in Entra', setup: 'Set up again' };

/** Follows the current job: polls while it runs and calls onFinished once when it stops. */
export function useEntraJob(onFinished?: (job: Job) => void) {
  const [job, setJob] = useState<Job | null>(null);
  const seen = useRef<Record<string, Job['state']>>({});
  const cb = useRef(onFinished);
  cb.current = onFinished;

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ job: Job | null }>('/api/entra-admin/job');
      setJob(r.job);
      return r.job;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (job?.state !== 'running') return;
    const t = setInterval(() => void refresh(), 1500);
    return () => clearInterval(t);
  }, [job?.state, job?.id, refresh]);

  useEffect(() => {
    if (!job) return;
    const before = seen.current[job.id];
    seen.current[job.id] = job.state;
    if (before === 'running' && job.state !== 'running') cb.current?.(job);
  }, [job]);

  return { job, setJob, refresh, running: job?.state === 'running' };
}

const ICON: Record<JobStep['status'], [string, string]> = {
  pending: ['○', 'text-slate-300'],
  running: ['', 'text-indigo-600'],
  done: ['✓', 'text-emerald-600'],
  warning: ['!', 'text-amber-600'],
  skipped: ['–', 'text-slate-400'],
  failed: ['✗', 'text-rose-600'],
};

export function JobSteps({ job, compact = false }: { job: Job; compact?: boolean }) {
  let lastGroup = '';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-slate-800">{KIND[job.kind] ?? job.kind}</span>
        <Badge tone={job.state === 'running' ? 'blue' : job.state === 'done' ? 'green' : 'red'}>
          {job.state === 'running' ? 'running' : job.state === 'done' ? 'finished' : 'failed'}
        </Badge>
        <span className="text-xs text-slate-500">
          started {fmtTime(job.startedAt)}
          {job.finishedAt && ` · finished ${fmtTime(job.finishedAt)}`}
        </span>
      </div>
      <ul className={`space-y-1 ${compact ? 'max-h-72 overflow-auto' : ''}`}>
        {job.steps.map((s) => {
          const g = s.id.includes('.') ? s.id.split('.')[0]! : '';
          const header = g && g !== lastGroup ? GROUP[g] ?? g : null;
          lastGroup = g;
          return (
            <li key={s.id}>
              {header && <div className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{header}</div>}
              <div className="flex gap-2 text-sm">
                <span className={`w-4 shrink-0 text-center font-bold ${ICON[s.status][1]}`}>{s.status === 'running' ? <Spinner /> : ICON[s.status][0]}</span>
                <span className="min-w-0">
                  <span className={s.status === 'pending' || s.status === 'skipped' ? 'text-slate-500' : 'text-slate-800'}>{s.label}</span>
                  {s.detail && <span className={`block break-words text-xs ${s.status === 'failed' ? 'text-rose-700' : s.status === 'warning' ? 'text-amber-700' : 'text-slate-500'}`}>{s.detail}</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {job.state === 'failed' && job.error && <Alert tone="red" title="The job stopped">{job.error}</Alert>}
    </div>
  );
}

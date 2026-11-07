import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link, useParams } from 'react-router';
import { api, useAction, useApi } from '../api.ts';
import { Alert, Badge, Card, ErrorText, PageHeader, PROTOCOL_TONE, Spinner } from '../components/ui.tsx';

type LabCheck = { id: string; title: string; type: 'identity' | 'trace' | 'scim' | 'manual'; hint?: string };
type LabMeta = { id: string; title: string; track: string; protocol: string; provider: string; difficulty: string; duration: string; summary: string; prerequisites: string[]; checks: LabCheck[]; completed?: number; total?: number };
type Progress = Record<string, { status: string; completedAt: string | null }>;

const DIFF_TONE = { beginner: 'green', intermediate: 'amber', advanced: 'red' } as const;
const SPA_PREFIXES = ['/connections', '/test/', '/rbac', '/kerberos', '/scim-lab', '/trace', '/tools', '/labs'];

export function LabList() {
  const labs = useApi<LabMeta[]>('/api/labs');
  const tracks = [...new Set((labs.data ?? []).map((l) => l.track))];
  return (
    <div>
      <PageHeader title="Guided labs" subtitle="Step-by-step exercises. Each lab tells you what to configure in Entra, what to click in the lab, what to look for - and checks automatically whether you got there." />
      {labs.error && <Alert tone="red">{labs.error}</Alert>}
      <div className="space-y-6">
        {tracks.map((t) => (
          <section key={t}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{t}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {(labs.data ?? [])
                .filter((l) => l.track === t)
                .map((l) => (
                  <Link key={l.id} to={`/labs/${l.id}`} className="card card-b block transition hover:border-indigo-300 hover:shadow">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-slate-900">{l.title}</div>
                      {l.total ? (
                        <Badge tone={l.completed === l.total ? 'green' : 'slate'}>
                          {l.completed}/{l.total}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{l.summary}</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Badge tone={PROTOCOL_TONE[l.protocol] ?? 'slate'}>{l.protocol}</Badge>
                      <Badge tone={DIFF_TONE[l.difficulty as keyof typeof DIFF_TONE] ?? 'slate'}>{l.difficulty}</Badge>
                      <Badge>{l.duration}</Badge>
                      {l.provider !== 'any' && <Badge tone="blue">{l.provider}</Badge>}
                    </div>
                  </Link>
                ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function LabView() {
  const { id } = useParams();
  const lab = useApi<{ meta: LabMeta; body: string; progress: Progress }>(`/api/labs/${id}`);
  const [results, setResults] = useState<Record<string, { passed: boolean; detail: string }>>({});
  const a = useAction();

  if (lab.error) return <Alert tone="red">{lab.error}</Alert>;
  if (!lab.data) return <Spinner />;
  const { meta, body } = lab.data;
  const progress = lab.data.progress;
  const passed = (cid: string) => progress[cid]?.status === 'passed';

  const check = () =>
    a.run(async () => {
      const r = await api<{ results: Array<{ id: string; passed: boolean; detail: string }>; progress: Progress }>(`/api/labs/${meta.id}/check`, { method: 'POST' });
      setResults(Object.fromEntries(r.results.map((x) => [x.id, x])));
      lab.setData({ ...lab.data!, progress: r.progress });
    });
  const tick = (cid: string, done: boolean) =>
    a.run(async () => {
      const r = await api<{ progress: Progress }>(`/api/labs/${meta.id}/progress`, { body: { checkId: cid, done } });
      lab.setData({ ...lab.data!, progress: r.progress });
    });
  const doneCount = meta.checks.filter((c) => passed(c.id)).length;

  return (
    <div>
      <div className="mb-3 text-sm">
        <Link className="text-indigo-600 hover:underline" to="/labs">
          ← All labs
        </Link>
      </div>
      <PageHeader
        title={meta.title}
        subtitle={meta.summary}
        actions={
          <div className="flex flex-wrap gap-1">
            <Badge tone={PROTOCOL_TONE[meta.protocol] ?? 'slate'}>{meta.protocol}</Badge>
            <Badge tone={DIFF_TONE[meta.difficulty as keyof typeof DIFF_TONE] ?? 'slate'}>{meta.difficulty}</Badge>
            <Badge>{meta.duration}</Badge>
          </div>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <article className="card card-b prose-lab min-w-0">
          {meta.prerequisites.length > 0 && (
            <Alert tone="blue" title="Before you start">
              <ul className="list-disc pl-5">
                {meta.prerequisites.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Alert>
          )}
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href = '', children }) =>
                SPA_PREFIXES.some((p) => href.startsWith(p)) || href === '/' ? (
                  <Link to={href}>{children}</Link>
                ) : (
                  <a href={href} target={/^https?:/.test(href) ? '_blank' : undefined} rel="noreferrer">
                    {children}
                  </a>
                ),
            }}
          >
            {body}
          </ReactMarkdown>
        </article>
        <aside className="lg:sticky lg:top-16 lg:self-start">
          <Card title={`Checks ${doneCount}/${meta.checks.length}`} actions={meta.checks.some((c) => c.type !== 'manual') && <button type="button" className="btn-primary btn-sm" disabled={a.busy} onClick={() => void check()}>{a.busy && <Spinner />} Check my progress</button>}>
            {meta.checks.length === 0 ? (
              <p className="muted">This guide has no checks - read and explore.</p>
            ) : (
              <ul className="space-y-3">
                {meta.checks.map((c) => {
                  const ok = passed(c.id);
                  const r = results[c.id];
                  return (
                    <li key={c.id} className="flex gap-2 text-sm">
                      {c.type === 'manual' ? (
                        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-indigo-600" checked={ok} onChange={(e) => void tick(c.id, e.target.checked)} />
                      ) : (
                        <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white ${ok ? 'bg-emerald-500' : 'bg-slate-300'}`}>{ok ? '✓' : ''}</span>
                      )}
                      <span>
                        <span className={ok ? 'text-slate-500 line-through decoration-emerald-400' : 'font-medium text-slate-800'}>{c.title}</span>
                        {c.type !== 'manual' && <span className="ml-1 text-[11px] uppercase text-slate-400">auto</span>}
                        {r && !r.passed && <span className="block text-xs text-amber-700">{r.detail}</span>}
                        {r && r.passed && <span className="block text-xs text-emerald-700">{r.detail}</span>}
                        {!r && !ok && c.hint && <span className="block text-xs text-slate-500">{c.hint}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <ErrorText error={a.error} />
          </Card>
        </aside>
      </div>
    </div>
  );
}

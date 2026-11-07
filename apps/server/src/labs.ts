// Guided labs: markdown files with YAML front matter (labs/**/*.md). Each lab can declare checks
// that the lab verifies automatically against the session, the protocol trace and the SCIM store.
import express, { Router, type Request, type Response } from 'express';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import YAML from 'yaml';
import { cfg } from './config.ts';
import { getDb, nowIso } from './db.ts';
import { sessionIdentities } from './identity.ts';
import { listResources } from './scim/store.ts';
import { listTrace } from './trace.ts';

export type LabCheck = {
  id: string;
  title: string;
  type: 'identity' | 'trace' | 'scim' | 'manual';
  protocol?: string;
  provider?: string;
  connection?: string;
  claim?: string;
  includes?: string;
  exists?: boolean;
  step?: string;
  level?: string;
  contains?: string;
  resource?: 'User' | 'Group';
  min?: number;
  inactive?: boolean;
  hint?: string;
};

export type LabMeta = {
  id: string;
  title: string;
  track: string;
  protocol: string;
  provider: string;
  difficulty: string;
  duration: string;
  order: number;
  summary: string;
  prerequisites: string[];
  checks: LabCheck[];
  file: string;
};

const TRACK_ORDER = ['Getting started', 'OIDC', 'OAuth 2.0', 'RBAC', 'SAML', 'Kerberos', 'SCIM', 'Concepts'];

function walk(dir: string): string[] {
  let out: string[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out = out.concat(walk(p));
    else if (e.endsWith('.md') && !e.startsWith('_') && e.toLowerCase() !== 'readme.md') out.push(p);
  }
  return out;
}

export function parseLab(text: string, file: string): { meta: LabMeta; body: string } {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const fm = m ? (YAML.parse(m[1]!) ?? {}) : {};
  const body = m ? m[2]! : text;
  return {
    meta: {
      id: String(fm.id ?? file.replace(/[\\/]/g, '-').replace(/\.md$/, '')),
      title: String(fm.title ?? 'Untitled lab'),
      track: String(fm.track ?? 'Concepts'),
      protocol: String(fm.protocol ?? 'general'),
      provider: String(fm.provider ?? 'any'),
      difficulty: String(fm.difficulty ?? 'beginner'),
      duration: String(fm.duration ?? '15 min'),
      order: Number(fm.order ?? 100),
      summary: String(fm.summary ?? ''),
      prerequisites: (fm.prerequisites ?? []).map(String),
      checks: (fm.checks ?? []).map((c: any, i: number) => ({ id: String(c.id ?? `check-${i + 1}`), title: String(c.title ?? c.id), type: c.type ?? 'manual', ...c })),
      file,
    },
    body,
  };
}

export function loadLabs() {
  const dir = cfg().labsDir;
  return walk(dir)
    .map((f) => parseLab(readFileSync(f, 'utf8'), relative(dir, f)))
    .sort((a, b) => {
      const t = TRACK_ORDER.indexOf(a.meta.track) - TRACK_ORDER.indexOf(b.meta.track);
      return t !== 0 ? t : a.meta.order - b.meta.order || a.meta.title.localeCompare(b.meta.title);
    });
}

function progressFor(labId: string): Record<string, { status: string; completedAt: string | null }> {
  const rows = getDb().prepare('SELECT check_id, status, completed_at FROM lab_progress WHERE lab_id = ?').all(labId) as any[];
  return Object.fromEntries(rows.map((r) => [r.check_id, { status: r.status, completedAt: r.completed_at }]));
}

function setProgress(labId: string, checkId: string, status: 'passed' | 'pending') {
  getDb()
    .prepare('INSERT INTO lab_progress (lab_id, check_id, status, completed_at) VALUES (?,?,?,?) ON CONFLICT(lab_id, check_id) DO UPDATE SET status = excluded.status, completed_at = excluded.completed_at')
    .run(labId, checkId, status, status === 'passed' ? nowIso() : null);
}

function evalCheck(req: Request, c: LabCheck): { passed: boolean; detail: string } {
  switch (c.type) {
    case 'identity': {
      const ids = sessionIdentities(req).filter((i) => (!c.protocol || i.protocol === c.protocol) && (!c.provider || i.provider === c.provider) && (!c.connection || i.connection === c.connection));
      if (!ids.length) return { passed: false, detail: `No ${c.protocol ?? ''} sign-in${c.provider ? ` with ${c.provider}` : ''} in this browser session.` };
      if (!c.claim) return { passed: true, detail: `Signed in as ${ids[0]!.name ?? ids[0]!.subject}` };
      for (const i of ids) {
        const source: Record<string, unknown> = c.claim === 'roles' ? { roles: i.roles } : c.claim === 'groups' ? { groups: i.groups } : { ...i.claims, ...(i.oidc?.accessTokenClaims ?? {}) };
        const v = source[c.claim];
        const vals = Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)];
        if (c.includes ? vals.some((x) => x.toLowerCase().includes(c.includes!.toLowerCase())) : vals.length > 0) return { passed: true, detail: `${c.claim} = ${JSON.stringify(v)}` };
      }
      return { passed: false, detail: `Claim/attribute "${c.claim}"${c.includes ? ` containing "${c.includes}"` : ''} not found in the current sign-in.` };
    }
    case 'trace': {
      const events = listTrace({ protocol: c.protocol, step: c.step, limit: 2000 }).filter(
        (e) => (!c.level || e.level === c.level) && (!c.connection || e.connection === c.connection) && (!c.contains || `${e.summary} ${JSON.stringify(e.payload ?? '')}`.toLowerCase().includes(c.contains.toLowerCase())),
      );
      return events.length ? { passed: true, detail: `Seen: ${events[events.length - 1]!.summary}` } : { passed: false, detail: 'No matching event in the protocol trace yet.' };
    }
    case 'scim': {
      const items = listResources(c.resource ?? 'User').filter((r) => (c.inactive ? r.data.active === false : true));
      const min = c.min ?? 1;
      return items.length >= min ? { passed: true, detail: `${items.length} ${c.resource ?? 'User'}(s) found` } : { passed: false, detail: `Need at least ${min} ${c.inactive ? 'inactive ' : ''}${c.resource ?? 'User'}(s); found ${items.length}.` };
    }
    default:
      return { passed: false, detail: 'Tick this step yourself when done.' };
  }
}

export function labsRouter() {
  const r = Router();
  r.use('/api/labs', express.json());

  r.get('/api/labs', (_req: Request, res: Response) => {
    res.json(
      loadLabs().map(({ meta }) => {
        const p = progressFor(meta.id);
        return { ...meta, completed: meta.checks.filter((c) => p[c.id]?.status === 'passed').length, total: meta.checks.length };
      }),
    );
  });

  r.get('/api/labs/:id', (req: Request, res: Response) => {
    const lab = loadLabs().find((l) => l.meta.id === req.params.id);
    if (!lab) return res.status(404).json({ error: 'Lab not found' });
    res.json({ ...lab, progress: progressFor(lab.meta.id) });
  });

  r.post('/api/labs/:id/check', (req: Request, res: Response) => {
    const lab = loadLabs().find((l) => l.meta.id === req.params.id);
    if (!lab) return res.status(404).json({ error: 'Lab not found' });
    const results = lab.meta.checks.map((c) => {
      if (c.type === 'manual') return { id: c.id, passed: progressFor(lab.meta.id)[c.id]?.status === 'passed', detail: 'Manual step' };
      const r2 = evalCheck(req, c);
      if (r2.passed) setProgress(lab.meta.id, c.id, 'passed');
      return { id: c.id, ...r2 };
    });
    res.json({ results, progress: progressFor(lab.meta.id) });
  });

  r.post('/api/labs/:id/progress', (req: Request, res: Response) => {
    setProgress(String(req.params.id), String(req.body?.checkId), req.body?.done ? 'passed' : 'pending');
    res.json({ progress: progressFor(String(req.params.id)) });
  });

  return r;
}

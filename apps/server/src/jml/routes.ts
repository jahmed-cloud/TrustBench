// HTTP API for the role model designer and the joiner / mover / leaver scenarios.
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { getPolicy } from '../rbac.ts';
import { trace } from '../trace.ts';
import { adminStatus } from '../entra-admin/auth.ts';
import { explainGraphError, GraphError, GuardError } from '../entra-admin/graph.ts';
import { labObjects } from '../entra-admin/setup.ts';
import { applyEntraModel, type ApplyResult } from './entra.ts';
import { KeycloakError, ensureRealmRole, isReachable, ensureGroup, setGroupRoles } from './keycloak.ts';
import { DEFAULT_MODEL, applyToPolicy, entraGroupIds, getRoleModel, preview, saveRoleModel } from './rolemodel.ts';
import { getState, inspect, runStep, type StepId, type Target } from './scenario.ts';
import { setSetting } from '../settings.ts';

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e: any) {
    if (res.headersSent) return next(e);
    const status = e instanceof GuardError ? 403 : e instanceof GraphError ? (e.status >= 500 ? 502 : e.status) : e instanceof KeycloakError ? (e.status >= 500 ? 503 : e.status) : (e.status ?? 500);
    if (status >= 500 && e.status === undefined) console.error(e); // unexpected; known failures carry a status
    res.status(status).json({ error: e instanceof GraphError || e instanceof GuardError ? explainGraphError(e) : e.message });
  }
};

function target(v: unknown): Target {
  if (v !== 'keycloak' && v !== 'entra') throw Object.assign(new Error('target must be keycloak or entra'), { status: 400 });
  return v;
}

export function lifecycleRouter() {
  const r = Router();
  r.use('/api/lifecycle', express.json({ limit: '200kb' }));

  r.get(
    '/api/lifecycle/model',
    h(async () => ({
      model: getRoleModel(),
      defaults: DEFAULT_MODEL,
      policy: getPolicy(),
      entraGroups: entraGroupIds(),
      targets: { keycloak: await isReachable(), entra: { signedIn: adminStatus().signedIn, setUp: !!labObjects()?.web } },
    })),
  );

  r.put('/api/lifecycle/model', h((req) => ({ model: saveRoleModel(req.body?.model ?? req.body) })));
  r.post(
    '/api/lifecycle/model/reset',
    h(() => {
      setSetting('rolemodel', null);
      return { model: getRoleModel() };
    }),
  );

  r.get('/api/lifecycle/preview', h((req) => preview(getRoleModel(), String(req.query.department ?? ''))));

  /** Saves the model, then writes it into Entra (optional), the TrustBench RBAC policy and Keycloak (optional). */
  r.post(
    '/api/lifecycle/model/apply',
    h(async (req) => {
      const m = saveRoleModel(req.body?.model);
      const results: ApplyResult[] = [];
      if (req.body?.entra) {
        try {
          results.push(...(await applyEntraModel(m)));
        } catch (e) {
          results.push({ target: 'Entra ID', status: 'failed', detail: explainGraphError(e) });
        }
      }
      const policy = applyToPolicy(m, req.body?.resources);
      results.push({ target: 'TrustBench RBAC policy', status: 'done', detail: `${m.rules.length} group → role entries${Object.keys(entraGroupIds()).length ? ' (names and Entra object IDs)' : ''}; ${policy.resources.length} resources` });
      if (req.body?.keycloak) {
        try {
          for (const role of m.roles) await ensureRealmRole(role.value, role.description);
          const lines: string[] = [];
          for (const rule of m.rules) {
            const g = await ensureGroup(rule.group);
            const d = await setGroupRoles(g.id, rule.roles, m.roles.map((x) => x.value));
            lines.push(`${rule.group} → ${rule.roles.join(', ') || '(none)'}${d.added.length || d.removed.length ? ' (changed)' : ''}`);
          }
          results.push({ target: 'Keycloak realm trustbench', status: 'done', detail: `realm roles ensured; groups ${lines.join('; ')}` });
        } catch (e: any) {
          results.push({ target: 'Keycloak realm trustbench', status: 'failed', detail: e.message });
        }
      }
      trace({ protocol: 'lifecycle', step: 'rolemodel.apply', level: results.some((x) => x.status === 'failed') ? 'warn' : 'success', summary: `Role model applied: ${results.map((x) => `${x.target} ${x.status}`).join(', ')}`, payload: { model: m, results } });
      return { model: m, results, policy };
    }),
  );

  r.get('/api/lifecycle/jml/:target', h((req) => inspect(target(req.params.target))));

  r.post(
    '/api/lifecycle/jml/:target/forget',
    h((req) => {
      const t = target(req.params.target);
      setSetting(`jml.${t}`, null);
      return { state: getState(t) };
    }),
  );

  r.post(
    '/api/lifecycle/jml/:target/:step',
    h((req) => {
      const step = String(req.params.step) as StepId;
      return runStep(target(req.params.target), step, { department: req.body?.department ? String(req.body.department) : undefined });
    }),
  );

  return r;
}

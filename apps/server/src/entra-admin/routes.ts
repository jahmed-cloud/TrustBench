// HTTP API of the Entra admin page (/entra). Admin tokens never leave this process: these routes return status,
// job progress and Entra state, never a token.
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { trace } from '../trace.ts';
import { AdminAuthError, adminStatus, beginSetupAppLogin, clearSetupApp, cliLogin, cliStatus, completeSetupAppLogin, saveSetupApp, setupAppSummary, signOutAdmin } from './auth.ts';
import { GraphError, GuardError, explainGraphError, pause } from './graph.ts';
import {
  ENTRA_DRILLS,
  addAssignment,
  applySetting,
  fixAllDrills,
  labState,
  preflight,
  removeAssignment,
  rolloverSamlSigning,
  rotateSecret,
  scimAction,
  scimStatus,
  searchDirectory,
  setDrill,
  setMyRole,
  useCertificate,
  type AppKey,
} from './manage.ts';
import { SETUP_STEPS, TEARDOWN_STEPS, currentJob, inventory, labObjects, listLabApps, prefixed, runSetup, runTeardown, startJob, subContext, type JobContext } from './setup.ts';

const APPS: AppKey[] = ['web', 'api', 'saml', 'scim'];

function appParam(v: unknown): AppKey {
  const a = String(v ?? '') as AppKey;
  if (!APPS.includes(a)) throw Object.assign(new Error(`app must be one of ${APPS.join(', ')}`), { status: 400 });
  return a;
}

type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;

/** Runs a handler and turns Graph / guard / auth errors into JSON the page can show. */
const h = (fn: Handler) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e: any) {
    if (res.headersSent) return next(e);
    const status = e instanceof AdminAuthError ? 401 : e instanceof GuardError ? 403 : e instanceof GraphError ? (e.status === 401 ? 401 : e.status >= 500 ? 502 : e.status) : (e.status ?? 500);
    if (status >= 500 && !(e instanceof GraphError)) console.error(e);
    res.status(status).json({ error: explainGraphError(e), code: e instanceof GraphError ? e.code : undefined, signInAgain: status === 401 || undefined });
  }
};

/** Waits until deleted TrustBench apps no longer show up in the directory (so a rebuild does not try to adopt them). */
export async function waitUntilAppsGone(ctx: JobContext, id: string) {
  await ctx.step(id, async (note) => {
    for (let i = 0; i < 20; i++) {
      const left = await listLabApps();
      if (!left.length) return note(i ? `Directory caught up after ${i * 3} s` : 'Nothing left');
      await pause(3000);
    }
    note('Some deleted apps are still listed; setup will adopt them if they reappear.');
  });
}

export type RebuildOptions = { permanent?: boolean; deleteUsers?: boolean; testUsers?: boolean; scim?: boolean };

/** Teardown, then setup again, as one job. */
export function startRebuild(opts: RebuildOptions) {
  const steps = [...prefixed('teardown.', TEARDOWN_STEPS), ['wait', 'Wait for the directory to catch up'] as [string, string], ...prefixed('setup.', SETUP_STEPS)];
  return startJob('rebuild', steps, async (ctx) => {
    await runTeardown(subContext(ctx, 'teardown.'), { permanent: opts.permanent ?? true, deleteUsers: opts.deleteUsers ?? true });
    await waitUntilAppsGone(ctx, 'wait');
    return runSetup(subContext(ctx, 'setup.'), { testUsers: !!opts.testUsers, scim: !!opts.scim, adopt: true });
  });
}

function requireAdmin() {
  if (!adminStatus().signedIn) throw new AdminAuthError('No Entra admin is signed in. Connect an admin first.');
}

export function entraAdminRouter() {
  const r = Router();
  r.use('/api/entra-admin', express.json({ limit: '100kb' }));

  // ---------------------------------------------------------------- admin sign-in (setup app, browser redirect)

  r.get('/entra-admin/login', async (req: Request, res: Response) => {
    try {
      const url = await beginSetupAppLogin(req);
      req.session.save(() => res.redirect(url));
    } catch (e: any) {
      res.redirect(`/entra?error=${encodeURIComponent(e.message)}`);
    }
  });

  r.get('/entra-admin/callback', async (req: Request, res: Response) => {
    try {
      await completeSetupAppLogin(req);
      res.redirect('/entra?signedIn=1');
    } catch (e: any) {
      const msg = e?.error_description ?? e?.message ?? String(e);
      trace({ protocol: 'entra-admin', step: 'admin.login.failed', direction: 'in', level: 'error', summary: `Admin sign-in failed: ${msg}` });
      res.redirect(`/entra?error=${encodeURIComponent(msg)}`);
    }
  });

  // ---------------------------------------------------------------- status and connect

  r.get(
    '/api/entra-admin/status',
    h(() => {
      const o = labObjects();
      return {
        admin: adminStatus(),
        setupApp: setupAppSummary(),
        lab: o?.web ? { setUp: true, tenantId: o.tenantId, createdAt: o.createdAt, createdBy: o.createdBy, scim: !!o.scim } : { setUp: false },
        job: currentJob(),
        drills: ENTRA_DRILLS.map((d) => ({ id: d.id, app: d.app, label: d.label, expect: d.expect })),
      };
    }),
  );

  r.put('/api/entra-admin/setup-app', h((req) => saveSetupApp(req.body ?? {})));
  r.delete(
    '/api/entra-admin/setup-app',
    h(() => {
      clearSetupApp();
      return setupAppSummary();
    }),
  );

  r.get('/api/entra-admin/cli/status', h(() => cliStatus()));
  r.post('/api/entra-admin/cli/login', h((req) => cliLogin(req.body?.tenant ? String(req.body.tenant).trim() : undefined)));
  r.post(
    '/api/entra-admin/signout',
    h(async () => {
      await signOutAdmin();
      return { ok: true };
    }),
  );

  r.get(
    '/api/entra-admin/preflight',
    h(() => {
      requireAdmin();
      return preflight();
    }),
  );

  // ---------------------------------------------------------------- jobs

  r.get('/api/entra-admin/job', h(() => ({ job: currentJob() })));

  r.post(
    '/api/entra-admin/setup',
    h((req) => {
      requireAdmin();
      const b = req.body ?? {};
      const { job } = startJob(b.adopt ? 'repair' : 'setup', SETUP_STEPS, (ctx) => runSetup(ctx, { testUsers: !!b.testUsers, scim: !!b.scim, adopt: !!b.adopt }));
      return { job };
    }),
  );

  r.post(
    '/api/entra-admin/teardown',
    h((req) => {
      requireAdmin();
      const b = req.body ?? {};
      const { job } = startJob('teardown', TEARDOWN_STEPS, (ctx) => runTeardown(ctx, { permanent: b.permanent !== false, deleteUsers: b.deleteUsers !== false }));
      return { job };
    }),
  );

  r.post(
    '/api/entra-admin/rebuild',
    h((req) => {
      requireAdmin();
      const b = req.body ?? {};
      return { job: startRebuild({ permanent: b.permanent !== false, deleteUsers: b.deleteUsers !== false, testUsers: !!b.testUsers, scim: !!b.scim }).job };
    }),
  );

  r.get(
    '/api/entra-admin/inventory',
    h(async () => {
      requireAdmin();
      const i = await inventory();
      return { apps: i.apps.map((a: any) => ({ id: a.id, appId: a.appId, displayName: a.displayName })), users: i.users.map((u: any) => ({ id: u.id, userPrincipalName: u.userPrincipalName, displayName: u.displayName })), groups: i.groups.map((g) => ({ id: g.id, displayName: g.displayName })) };
    }),
  );

  // ---------------------------------------------------------------- state and changes

  r.get(
    '/api/entra-admin/state',
    h(() => {
      requireAdmin();
      return labState();
    }),
  );

  r.post(
    '/api/entra-admin/settings',
    h(async (req) => {
      requireAdmin();
      await applySetting(appParam(req.body?.app), String(req.body?.key ?? ''), req.body?.value);
      return labState();
    }),
  );

  r.post(
    '/api/entra-admin/assignments',
    h(async (req) => {
      requireAdmin();
      const principalId = String(req.body?.principalId ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(principalId)) throw Object.assign(new Error('principalId must be a user or group object ID'), { status: 400 });
      const role = req.body?.role ? String(req.body.role) : null;
      return { result: await addAssignment(appParam(req.body?.app), principalId, role) };
    }),
  );

  r.delete(
    '/api/entra-admin/assignments/:app/:id',
    h(async (req) => {
      requireAdmin();
      await removeAssignment(appParam(req.params.app), String(req.params.id));
      return { ok: true };
    }),
  );

  r.post(
    '/api/entra-admin/my-role',
    h(async (req) => {
      requireAdmin();
      await setMyRole(appParam(req.body?.app), req.body?.role ? String(req.body.role) : null);
      return { ok: true };
    }),
  );

  r.get(
    '/api/entra-admin/search',
    h((req) => {
      requireAdmin();
      return searchDirectory(req.query.kind === 'groups' ? 'groups' : 'users', String(req.query.q ?? ''));
    }),
  );

  r.post(
    '/api/entra-admin/secret/rotate',
    h((req) => {
      requireAdmin();
      return rotateSecret(req.body?.app === 'api' ? 'api' : 'web');
    }),
  );

  r.post(
    '/api/entra-admin/certificate',
    h(async (req) => {
      requireAdmin();
      await useCertificate(!!req.body?.on);
      return { ok: true };
    }),
  );

  r.post(
    '/api/entra-admin/saml-signing/rollover',
    h(() => {
      requireAdmin();
      return rolloverSamlSigning();
    }),
  );

  r.get(
    '/api/entra-admin/scim',
    h(() => {
      requireAdmin();
      return scimStatus();
    }),
  );

  r.post(
    '/api/entra-admin/scim/:action',
    h((req) => {
      requireAdmin();
      const a = String(req.params.action);
      if (!['start', 'pause', 'restart', 'sync-secrets'].includes(a)) throw Object.assign(new Error('Unknown SCIM action'), { status: 400 });
      return scimAction(a as 'start' | 'pause' | 'restart' | 'sync-secrets');
    }),
  );

  r.post(
    '/api/entra-admin/drills/:id',
    h(async (req) => {
      requireAdmin();
      await setDrill(String(req.params.id), req.body?.broken !== false);
      return labState();
    }),
  );

  r.post(
    '/api/entra-admin/drills-fix-all',
    h(async () => {
      requireAdmin();
      await fixAllDrills();
      trace({ protocol: 'entra-admin', step: 'entra.drill.fix', level: 'success', summary: 'All Entra drills fixed' });
      return labState();
    }),
  );

  return r;
}

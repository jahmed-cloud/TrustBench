import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { cfg } from './config.ts';
import { getSetting, setSetting } from './settings.ts';
import { SqliteSessionStore } from './session-store.ts';
import { apiRouter } from './api.ts';
import { oidcRouter } from './oidc/routes.ts';
import { oauth2Router } from './oauth2/routes.ts';
import { samlRouter } from './saml/routes.ts';
import { scimRouter } from './scim/routes.ts';
import { kerberosRouter } from './kerberos/routes.ts';
import { rbacRouter } from './rbac-routes.ts';
import { labsRouter } from './labs.ts';
import { adminRouter } from './admin.ts';
import { entraAdminRouter } from './entra-admin/routes.ts';
import { lifecycleRouter } from './jml/routes.ts';
import { debuggerRouter } from './debugger.ts';
import { flowsRouter } from './flows.ts';
import { trace } from './trace.ts';

function sessionSecret() {
  if (cfg().sessionSecret) return cfg().sessionSecret;
  let s = getSetting<string | null>('session.secret', null);
  if (!s) {
    s = randomBytes(32).toString('base64url');
    setSetting('session.secret', s);
  }
  return s;
}

export function createApp() {
  const c = cfg();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  // SCIM uses bearer tokens, not cookies - mount it before the session middleware.
  app.use(scimRouter());

  app.use(
    session({
      name: 'trustbench_sid',
      secret: sessionSecret(),
      store: new SqliteSessionStore(),
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        // Cross-site POSTs (SAML ACS, OIDC form_post) and the front-channel logout iframe need SameSite=None; Secure.
        secure: c.secureCookies,
        sameSite: c.secureCookies ? 'none' : 'lax',
        maxAge: 8 * 3600_000,
      },
    }),
  );

  app.use(apiRouter());
  app.use(oidcRouter());
  app.use(oauth2Router());
  app.use(samlRouter());
  app.use(kerberosRouter());
  app.use(rbacRouter());
  app.use(labsRouter());
  app.use(adminRouter());
  app.use(entraAdminRouter());
  app.use(lifecycleRouter());
  app.use(debuggerRouter());
  app.use(flowsRouter());

  const publicDir = c.publicDir;
  if (existsSync(publicDir)) {
    app.use(express.static(publicDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|oidc\/|saml\/|scim\/|internal\/|protected\/|entra-admin\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.sendFile(join(publicDir, 'index.html'));
    });
  }

  app.use((req: Request, res: Response) => res.status(404).json({ error: 'not_found', path: req.path }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) {
      console.error(err);
      trace({ protocol: 'admin', step: 'server.error', level: 'error', summary: `${req.method} ${req.path}: ${err.message}` });
    }
    if (res.headersSent) return;
    res.status(status).json({ error: err.message ?? 'Internal error' });
  });

  return app;
}

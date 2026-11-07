// One-click reset (lab state or factory) and bootstrap import.
import express, { Router, type Request, type Response } from 'express';
import * as client from 'openid-client';
import { cfg } from './config.ts';
import { getDb } from './db.ts';
import { getConnection, importBootstrap, readBootstrap, seedDefaults } from './connections.ts';
import { getProvider } from './providers/index.ts';
import type { OidcConnConfig } from './providers/types.ts';
import { deleteSettings } from './settings.ts';
import { clearTrace, trace } from './trace.ts';
import { clearScim } from './scim/store.ts';
import { rotateScimToken } from './scim/routes.ts';
import { resetSamlState } from './saml/sp.ts';
import { resetOauthState } from './oauth2/routes.ts';
import { getOidcConfiguration, invalidateOidc } from './oidc/client.ts';
import { resetKerberosRealm } from './kerberos/routes.ts';
import { sessionIdentities } from './identity.ts';

async function idpLogoutUrls(req: Request) {
  const urls: Array<{ connection: string; url: string }> = [];
  for (const i of sessionIdentities(req).filter((x) => x.protocol === 'oidc')) {
    const conn = getConnection(i.connection);
    if (!conn) continue;
    try {
      const config = await getOidcConfiguration(conn as any);
      if (!config.serverMetadata().end_session_endpoint) continue;
      const extra = getProvider(conn.provider).oidc.endSessionParams(conn.config as OidcConnConfig, { idToken: i.oidc?.idToken, claims: i.claims });
      urls.push({ connection: i.connection, url: client.buildEndSessionUrl(config, { post_logout_redirect_uri: `${cfg().publicBaseUrl}/oidc/${i.connection}/logged-out`, ...extra }).toString() });
    } catch {
      /* skip */
    }
  }
  return urls;
}

export async function resetLab(mode: 'lab' | 'factory', opts: { skipKerberos?: boolean } = {}) {
  const db = getDb();
  const cleared: Record<string, string> = {};
  db.exec('DELETE FROM sessions');
  cleared.sessions = 'all test sessions signed out (local)';
  clearTrace();
  cleared.trace = 'protocol trace cleared';
  clearScim();
  cleared.scim = 'SCIM users and groups deleted';
  db.exec('DELETE FROM lab_progress');
  cleared.labs = 'lab progress reset';
  deleteSettings('drills.');
  deleteSettings('kerberos.lastIdentity');
  cleared.drills = 'break-it drills turned off';
  resetSamlState();
  resetOauthState();
  invalidateOidc();
  if (mode === 'factory') {
    db.exec('DELETE FROM connections');
    db.exec('DELETE FROM certs');
    db.exec("DELETE FROM settings WHERE key <> 'session.secret'");
    rotateScimToken();
    seedDefaults();
    cleared.factory = 'connections, certificates, RBAC policy and SCIM token re-created from defaults (.env / bootstrap output)';
  }
  let kerberos = 'skipped';
  if (!opts.skipKerberos) {
    try {
      await resetKerberosRealm();
      kerberos = 'realm LAB.LOCAL re-created from seed';
    } catch (e: any) {
      kerberos = `not reset: ${e.message}`;
    }
  }
  trace({ protocol: 'admin', step: 'admin.reset', level: 'success', summary: `${mode === 'factory' ? 'Factory' : 'Lab'} reset completed`, payload: { cleared, kerberos } });
  return { cleared, kerberos };
}

export function adminRouter() {
  const r = Router();
  r.use('/api/admin', express.json());

  r.post('/api/admin/reset', async (req: Request, res: Response) => {
    const mode = req.body?.mode === 'factory' ? 'factory' : 'lab';
    const logoutUrls = req.body?.signOutIdp ? await idpLogoutUrls(req) : [];
    const result = await resetLab(mode);
    req.session.destroy(() => {
      res.clearCookie('trustbench_sid', { path: '/', secure: cfg().secureCookies, sameSite: cfg().secureCookies ? 'none' : 'lax' });
      res.json({ ok: true, mode, ...result, next: logoutUrls[0]?.url ?? null, idpLogoutUrls: logoutUrls });
    });
  });

  r.get('/api/admin/bootstrap', (_req: Request, res: Response) => {
    const b = readBootstrap();
    res.json(b ? { present: true, tenantId: b.tenantId, createdAt: b.createdAt, web: b.web?.appId, api: b.api?.appId, saml: b.saml?.appId } : { present: false });
  });

  r.post('/api/admin/bootstrap/import', (_req: Request, res: Response) => {
    const out = importBootstrap();
    invalidateOidc();
    res.status(out.imported ? 200 : 400).json(out);
  });


  return r;
}

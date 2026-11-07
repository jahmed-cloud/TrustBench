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
import { adminStatus, signOutAdmin } from './entra-admin/auth.ts';
import { SETUP_STEPS, TEARDOWN_STEPS, prefixed, runSetup, runTeardown, startJob, subContext } from './entra-admin/setup.ts';
import { waitUntilAppsGone } from './entra-admin/routes.ts';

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
  // The Kerberos realm and SCIM data are rebuilt below, so the joiner / mover / leaver story starts over too.
  // A leftover kc-jml / tb-jml account is replaced by the next Joiner.
  deleteSettings('jml.');
  cleared.jml = 'joiner / mover / leaver scenario restarted';
  resetSamlState();
  resetOauthState();
  invalidateOidc();
  if (mode === 'factory') {
    db.exec('DELETE FROM connections');
    // Entra holds a copy of the entra / entra-saml certificates (client certificate, SAML encryption certificate);
    // regenerating them while the apps exist would silently break private_key_jwt and SAML token encryption.
    const keepEntraCerts = !!readBootstrap()?.tenantId;
    db.exec(keepEntraCerts ? "DELETE FROM certs WHERE id NOT LIKE '%:entra' AND id NOT LIKE '%:entra-saml'" : 'DELETE FROM certs');
    // The setup app (entraAdmin.*) and the test users of the Entra apps that still exist (entra.*) survive a factory reset.
    db.exec("DELETE FROM settings WHERE key <> 'session.secret' AND key NOT LIKE 'entraAdmin.%' AND key NOT LIKE 'entra.%'");
    rotateScimToken();
    seedDefaults();
    cleared.factory = `connections, certificates, RBAC policy and SCIM token re-created from defaults (.env / bootstrap output)${keepEntraCerts ? '; the Entra app certificates were kept because Entra has a copy' : ''}`;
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

export type EverythingOptions = { permanent?: boolean; rebuild?: boolean; testUsers?: boolean; scim?: boolean; signOutAdmin?: boolean };

/** "Reset everything, including Entra": delete what TrustBench created in Entra, factory-reset the lab, optionally set it all up again. */
export function startEverythingReset(o: EverythingOptions) {
  const steps: Array<[string, string]> = [
    ...prefixed('teardown.', TEARDOWN_STEPS),
    ['factory', 'Factory reset of the lab (sessions, trace, connections, certificates, Kerberos realm)'],
    ...(o.rebuild ? ([['wait', 'Wait for the directory to catch up'], ...prefixed('setup.', SETUP_STEPS)] as Array<[string, string]>) : []),
    ...(o.signOutAdmin ? ([['admin', 'Sign the Entra admin out of TrustBench']] as Array<[string, string]>) : []),
  ];
  return startJob('everything', steps, async (ctx) => {
    const teardown = await runTeardown(subContext(ctx, 'teardown.'), { permanent: o.permanent !== false, deleteUsers: true });
    const factory = await ctx.step('factory', async (note) => {
      const r = await resetLab('factory');
      note(`Kerberos: ${r.kerberos}`);
      return r;
    });
    trace({ protocol: 'admin', step: 'admin.reset.everything', level: 'success', summary: `Everything reset: ${teardown.apps} Entra app(s) and ${teardown.users} test user(s) deleted${teardown.permanent ? ' permanently' : ''}, lab factory-reset${o.rebuild ? ', rebuilding' : ''}`, payload: { teardown } });
    let setup: unknown = null;
    if (o.rebuild) {
      await waitUntilAppsGone(ctx, 'wait');
      setup = await runSetup(subContext(ctx, 'setup.'), { testUsers: !!o.testUsers, scim: !!o.scim, adopt: true });
    }
    if (o.signOutAdmin) await ctx.step('admin', () => signOutAdmin());
    return { teardown, factory: factory.cleared, setup };
  });
}

export function adminRouter() {
  const r = Router();
  r.use('/api/admin', express.json());

  r.post('/api/admin/reset', async (req: Request, res: Response) => {
    const b = req.body ?? {};
    const mode = b.mode === 'factory' ? 'factory' : b.mode === 'everything' ? 'everything' : 'lab';
    const logoutUrls = b.signOutIdp ? await idpLogoutUrls(req) : [];
    if (mode === 'everything') {
      if (!adminStatus().signedIn) return res.status(401).json({ error: 'Connect an Entra admin on the Entra admin page first: TrustBench needs it to delete the Entra apps.' });
      let job;
      try {
        job = startEverythingReset({ permanent: b.permanent !== false, rebuild: !!b.rebuild, testUsers: !!b.testUsers, scim: !!b.scim, signOutAdmin: !!b.signOutAdmin }).job;
      } catch (e: any) {
        return res.status(e.status ?? 500).json({ error: e.message });
      }
      // The factory reset inside the job signs every lab session out; the page follows the job through /api/entra-admin/job.
      return res.json({ ok: true, mode, job, next: logoutUrls[0]?.url ?? null, idpLogoutUrls: logoutUrls });
    }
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

// Kerberos lab API: proxies allow-listed actions to the workstation agent and the KDC agent,
// and adds error explanations. The browser never talks to the Kerberos containers directly.
import express, { Router, type Request, type Response } from 'express';
import { cfg } from '../config.ts';
import { lookupKrb } from '../dictionaries/krb.ts';
import { getPolicy } from '../rbac.ts';
import { getSetting } from '../settings.ts';
import { trace } from '../trace.ts';

async function agent(base: string, path: string, init: { method?: string; body?: unknown } = {}) {
  const resp = await fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json', 'x-internal-token': cfg().internalToken },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(60000),
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json: json as any };
}

export const kdc = (path: string, init?: { method?: string; body?: unknown }) => agent(cfg().kdcAgentUrl, path, init);
const workstation = (body: unknown) => agent(cfg().krbClientUrl, '/run', { method: 'POST', body });

function unreachable(res: Response, what: string, e: any) {
  res.status(503).json({ error: `${what} is not reachable (${e.cause?.code ?? e.message}). Is the Kerberos stack running? docker compose ps` });
}

export async function resetKerberosRealm() {
  const r = await kdc('/reset', { method: 'POST' });
  if (r.status !== 200) throw new Error(r.json.error ?? `KDC reset failed (${r.status})`);
  await workstation({ action: 'kdestroy' }).catch(() => undefined);
  return r.json;
}

export function kerberosRouter() {
  const r = Router();
  r.use('/api/kerberos', express.json());

  r.get('/api/kerberos/info', async (_req: Request, res: Response) => {
    const c = cfg();
    let status: unknown = { reachable: false };
    try {
      status = { reachable: true, ...(await kdc('/status')).json };
    } catch {
      /* keep unreachable */
    }
    const policy = getPolicy();
    res.json({
      realm: c.krb.realm,
      kdc: 'kdc.lab.local:88',
      servicePrincipal: `${c.krb.servicePrincipal}@${c.krb.realm}`,
      serviceUrl: 'http://krb-app.lab.local:8088',
      aliasUrl: 'http://krb-app-alias.lab.local:8088 (no SPN registered - for the wrong-SPN drill)',
      users: c.krb.users.map((u) => ({ principal: `${u.name}@${c.krb.realm}`, password: u.password, roles: policy.kerberosRoleMap[`${u.name}@${c.krb.realm}`] ?? [] })),
      resources: policy.resources,
      lastIdentity: getSetting('kerberos.lastIdentity', null),
      status,
    });
  });

  r.post('/api/kerberos/run', async (req: Request, res: Response) => {
    try {
      const { status, json } = await workstation(req.body);
      if (status !== 200) return res.status(status).json(json);
      const explanations = json.exitCode === 0 && !/HTTP\/1\.1 (401|403)/.test(json.stderr ?? '') ? [] : lookupKrb(`${json.stderr}\n${json.stdout}`);
      res.json({ ...json, explanations });
    } catch (e: any) {
      unreachable(res, 'The krb-client workstation', e);
    }
  });

  r.get('/api/kerberos/principals', async (_req: Request, res: Response) => {
    try {
      res.json((await kdc('/principals')).json);
    } catch (e: any) {
      unreachable(res, 'The KDC', e);
    }
  });

  r.post('/api/kerberos/principals', async (req: Request, res: Response) => {
    try {
      const out = await kdc('/principals', { method: 'POST', body: req.body });
      trace({ protocol: 'kerberos', connection: 'kdc', step: 'kdc.addprinc', level: out.status === 200 ? 'success' : 'error', summary: out.status === 200 ? `Principal ${req.body?.name} created` : `addprinc failed: ${out.json.error}`, payload: { ...out.json } });
      res.status(out.status).json(out.json);
    } catch (e: any) {
      unreachable(res, 'The KDC', e);
    }
  });

  r.delete('/api/kerberos/principals', async (req: Request, res: Response) => {
    try {
      const out = await kdc('/principals', { method: 'DELETE', body: { name: req.query.name } });
      res.status(out.status).json(out.json);
    } catch (e: any) {
      unreachable(res, 'The KDC', e);
    }
  });

  for (const action of ['rotate-service-key', 'export-keytab'] as const) {
    r.post(`/api/kerberos/${action}`, async (req: Request, res: Response) => {
      try {
        const out = await kdc(`/${action}`, { method: 'POST', body: req.body ?? {} });
        trace({
          protocol: 'kerberos',
          connection: 'kdc',
          step: `kdc.${action}`,
          level: out.status === 200 ? (action === 'rotate-service-key' ? 'warn' : 'success') : 'error',
          summary: action === 'rotate-service-key' ? 'Service key rotated in the KDC (kvno+1) but the keytab was NOT updated - expect KRB_AP_ERR_BADKEYVER' : 'Keytab re-exported with the current key version',
          payload: out.json,
        });
        res.status(out.status).json(out.json);
      } catch (e: any) {
        unreachable(res, 'The KDC', e);
      }
    });
  }

  r.get('/api/kerberos/keytab', async (_req: Request, res: Response) => {
    try {
      res.json((await kdc('/keytab')).json);
    } catch (e: any) {
      unreachable(res, 'The KDC', e);
    }
  });

  r.get('/api/kerberos/kdc-log', async (req: Request, res: Response) => {
    try {
      res.json((await kdc(`/log?since=${Number(req.query.since ?? 0)}`)).json);
    } catch (e: any) {
      unreachable(res, 'The KDC', e);
    }
  });

  r.post('/api/kerberos/reset', async (_req: Request, res: Response) => {
    try {
      const out = await resetKerberosRealm();
      trace({ protocol: 'kerberos', connection: 'kdc', step: 'kdc.reset', level: 'success', summary: 'Kerberos realm re-created from seed (new keys, new keytab, workstation tickets destroyed)' });
      res.json(out);
    } catch (e: any) {
      res.status(503).json({ error: e.message });
    }
  });

  return r;
}

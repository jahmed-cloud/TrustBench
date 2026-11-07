// SCIM 2.0 service provider endpoint that Entra ID (or Okta, ...) provisions users and groups into.
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cfg } from '../config.ts';
import { getSetting, setSetting } from '../settings.ts';
import { trace } from '../trace.ts';
import { matches, parseFilter, ScimError } from './filter.ts';
import { applyPatch } from './patch.ts';
import { createResource, deleteResource, getResource, groupsOfUser, listResources, saveResource, type ResourceType, type StoredResource } from './store.ts';

export const SCHEMAS = {
  user: 'urn:ietf:params:scim:schemas:core:2.0:User',
  group: 'urn:ietf:params:scim:schemas:core:2.0:Group',
  enterprise: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User',
  list: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
  error: 'urn:ietf:params:scim:api:messages:2.0:Error',
  patch: 'urn:ietf:params:scim:api:messages:2.0:PatchOp',
};

export function scimToken(): string {
  let t = getSetting<string>('scim.token', '');
  if (!t) {
    t = cfg().scimToken || randomBytes(24).toString('base64url');
    setSetting('scim.token', t);
  }
  return t;
}

export function rotateScimToken() {
  const t = randomBytes(24).toString('base64url');
  setSetting('scim.token', t);
  return t;
}

function baseUrl(req: Request) {
  const host = req.get('x-forwarded-host') ?? req.get('host');
  const proto = req.get('x-forwarded-proto') ?? req.protocol;
  return host ? `${proto}://${host}/scim/v2` : `${cfg().publicBaseUrl}/scim/v2`;
}

function render(req: Request, r: StoredResource) {
  const out: Record<string, any> = {
    ...r.data,
    schemas: r.data.schemas ?? [r.type === 'User' ? SCHEMAS.user : SCHEMAS.group],
    id: r.id,
    meta: { resourceType: r.type, created: r.created, lastModified: r.modified, version: `W/"${r.version}"`, location: `${baseUrl(req)}/${r.type}s/${r.id}` },
  };
  const excluded = String(req.query.excludedAttributes ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const k of Object.keys(out)) if (excluded.includes(k.toLowerCase())) delete out[k];
  const attributes = String(req.query.attributes ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (attributes.length) for (const k of Object.keys(out)) if (!['id', 'schemas', 'meta'].includes(k) && !attributes.includes(k.toLowerCase())) delete out[k];
  return out;
}

function sendScim(res: Response, status: number, body?: unknown) {
  res.status(status).type('application/scim+json');
  if (body === undefined) return res.end();
  return res.send(JSON.stringify(body));
}

function scimError(res: Response, e: ScimError | Error) {
  const status = e instanceof ScimError ? e.status : 500;
  return sendScim(res, status, { schemas: [SCHEMAS.error], status: String(status), scimType: e instanceof ScimError ? e.scimType : undefined, detail: e.message });
}

export function scimRouter() {
  const r = Router();
  r.use('/scim/v2', express.json({ type: ['application/json', 'application/scim+json'], limit: '1mb' }));

  // Trace every SCIM exchange (request + response) - the main learning surface for provisioning.
  r.use('/scim/v2', (req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    const origSend = res.send.bind(res);
    let responseBody: unknown;
    res.send = ((body: any) => {
      responseBody = body;
      return origSend(body);
    }) as any;
    res.on('finish', () => {
      let parsed: unknown = responseBody;
      try {
        parsed = typeof responseBody === 'string' && responseBody ? JSON.parse(responseBody) : responseBody;
      } catch {
        /* keep raw */
      }
      const ua = req.get('user-agent') ?? '';
      trace({
        protocol: 'scim',
        connection: /Azure|Microsoft/i.test(ua) ? 'entra-provisioning' : 'scim-client',
        step: `scim.${req.method.toLowerCase()}`,
        direction: 'in',
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'success',
        summary: `${req.method} ${req.originalUrl.replace(/^\/scim\/v2/, '')} → ${res.statusCode} (${Date.now() - started} ms)`,
        payload: { request: { method: req.method, url: req.originalUrl, userAgent: ua, body: req.body && Object.keys(req.body).length ? req.body : undefined }, response: { status: res.statusCode, body: parsed } },
      });
    });
    next();
  });

  r.use('/scim/v2', (req: Request, res: Response, next: NextFunction) => {
    const header = req.get('authorization') ?? '';
    const presented = Buffer.from(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
    const expected = Buffer.from(scimToken());
    if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
      res.set('WWW-Authenticate', 'Bearer realm="trustbench-scim"');
      return scimError(res, new ScimError(401, header ? 'Invalid bearer token (copy the Secret Token from the lab SCIM page)' : 'Missing "Authorization: Bearer <token>"'));
    }
    next();
  });

  r.get('/scim/v2/ServiceProviderConfig', (_req: Request, res: Response) =>
    sendScim(res, 200, {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      documentationUri: `${cfg().publicBaseUrl}/scim-lab`,
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: 'oauthbearertoken', name: 'OAuth Bearer Token', description: 'Static bearer token (Entra: Secret Token)', primary: true }],
    }),
  );

  r.get('/scim/v2/ResourceTypes', (req: Request, res: Response) =>
    sendScim(res, 200, {
      schemas: [SCHEMAS.list],
      totalResults: 2,
      Resources: [
        { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: SCHEMAS.user, schemaExtensions: [{ schema: SCHEMAS.enterprise, required: false }], meta: { location: `${baseUrl(req)}/ResourceTypes/User`, resourceType: 'ResourceType' } },
        { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: SCHEMAS.group, meta: { location: `${baseUrl(req)}/ResourceTypes/Group`, resourceType: 'ResourceType' } },
      ],
    }),
  );

  r.get('/scim/v2/Schemas', (_req: Request, res: Response) =>
    sendScim(res, 200, {
      schemas: [SCHEMAS.list],
      totalResults: 3,
      Resources: [
        { id: SCHEMAS.user, name: 'User', description: 'User account (attributes accepted as sent)' },
        { id: SCHEMAS.group, name: 'Group', description: 'Group' },
        { id: SCHEMAS.enterprise, name: 'EnterpriseUser', description: 'Enterprise User extension' },
      ],
    }),
  );

  for (const [plural, type] of [['Users', 'User'], ['Groups', 'Group']] as Array<[string, ResourceType]>) {
    r.get(`/scim/v2/${plural}`, (req: Request, res: Response) => {
      try {
        let items = listResources(type);
        if (typeof req.query.filter === 'string' && req.query.filter.trim()) {
          const f = parseFilter(req.query.filter);
          items = items.filter((i) => matches({ ...i.data, id: i.id }, f));
        }
        const startIndex = Math.max(1, Number(req.query.startIndex ?? 1) || 1);
        const count = Math.min(200, Math.max(0, Number(req.query.count ?? 100) || 100));
        const page = items.slice(startIndex - 1, startIndex - 1 + count);
        return sendScim(res, 200, { schemas: [SCHEMAS.list], totalResults: items.length, startIndex, itemsPerPage: page.length, Resources: page.map((p) => render(req, p)) });
      } catch (e: any) {
        return scimError(res, e);
      }
    });

    r.post(`/scim/v2/${plural}`, (req: Request, res: Response) => {
      try {
        const body = req.body ?? {};
        if (type === 'User' && !body.userName) throw new ScimError(400, 'userName is required', 'invalidValue');
        if (type === 'Group' && !body.displayName) throw new ScimError(400, 'displayName is required', 'invalidValue');
        if (type === 'User' && typeof body.active === 'string') body.active = body.active.toLowerCase() === 'true';
        const created = createResource(type, body);
        res.set('Location', `${baseUrl(req)}/${plural}/${created.id}`);
        return sendScim(res, 201, render(req, created));
      } catch (e: any) {
        return scimError(res, e);
      }
    });

    r.get(`/scim/v2/${plural}/:id`, (req: Request, res: Response) => {
      const found = getResource(type, String(req.params.id));
      return found ? sendScim(res, 200, render(req, found)) : scimError(res, new ScimError(404, `${type} ${req.params.id} not found`));
    });

    r.put(`/scim/v2/${plural}/:id`, (req: Request, res: Response) => {
      try {
        const found = getResource(type, String(req.params.id));
        if (!found) throw new ScimError(404, `${type} ${req.params.id} not found`);
        return sendScim(res, 200, render(req, saveResource(found, req.body ?? {})));
      } catch (e: any) {
        return scimError(res, e);
      }
    });

    r.patch(`/scim/v2/${plural}/:id`, (req: Request, res: Response) => {
      try {
        const found = getResource(type, String(req.params.id));
        if (!found) throw new ScimError(404, `${type} ${req.params.id} not found`);
        const data = structuredClone(found.data);
        applyPatch(data, req.body?.Operations ?? req.body?.operations);
        const saved = saveResource(found, data);
        // Entra accepts 204 or 200; returning the resource helps learners see the result.
        return sendScim(res, 200, render(req, saved));
      } catch (e: any) {
        return scimError(res, e);
      }
    });

    r.delete(`/scim/v2/${plural}/:id`, (req: Request, res: Response) => {
      const ok = deleteResource(type, String(req.params.id));
      return ok ? sendScim(res, 204) : scimError(res, new ScimError(404, `${type} ${req.params.id} not found`));
    });
  }

  // ---------------------------------------------------------------- lab UI APIs
  r.get('/api/scim/info', async (_req: Request, res: Response) => {
    const tunnel = await tunnelInfo();
    res.json({ token: scimToken(), localUrl: `${cfg().publicBaseUrl}/scim/v2`, tunnel, users: listResources('User').length, groups: listResources('Group').length });
  });

  r.post('/api/scim/token/rotate', (_req: Request, res: Response) => {
    const token = rotateScimToken();
    trace({ protocol: 'scim', step: 'scim.token.rotate', level: 'warn', summary: 'SCIM bearer token rotated - update the Secret Token in the IdP provisioning settings.' });
    res.json({ token });
  });

  // Replays an Entra-shaped provisioning conversation against this endpoint (no tenant needed).
  r.post('/api/scim/demo', express.json(), async (req: Request, res: Response) => {
    const sequence = JSON.parse(readFileSync(join(import.meta.dirname, 'entra-sample-sequence.json'), 'utf8')) as { steps: any[] };
    const keep = req.body?.mode === 'keep';
    const cut = sequence.steps.findIndex((s) => String(s.name).startsWith('Soft delete'));
    const steps = keep ? sequence.steps.slice(0, cut) : sequence.steps;
    // Start from a clean slate so the replay can run any number of times: remove the demo user and group if present.
    const demoUser = sequence.steps.find((s) => s.method === 'POST' && s.path === '/Users')?.body?.userName;
    const demoGroup = sequence.steps.find((s) => s.method === 'POST' && s.path === '/Groups')?.body?.displayName;
    for (const u of listResources('User')) if (demoUser && String(u.data.userName).toLowerCase() === String(demoUser).toLowerCase()) deleteResource('User', u.id);
    for (const g of listResources('Group')) if (demoGroup && g.data.displayName === demoGroup) deleteResource('Group', g.id);
    const vars: Record<string, string> = {};
    const sub = (s: string) => s.replace(/\{(\w+)\}/g, (_m, k) => vars[k] ?? `{${k}}`);
    const results = [];
    for (const step of steps) {
      const resp = await fetch(`http://127.0.0.1:${cfg().port}/scim/v2${sub(step.path)}`, {
        method: step.method,
        headers: { authorization: `Bearer ${scimToken()}`, 'content-type': 'application/scim+json', 'user-agent': 'TrustBench-Demo (Entra-shaped sequence)' },
        body: step.body ? sub(JSON.stringify(step.body)) : undefined,
      });
      const json: any = resp.status === 204 ? null : await resp.json().catch(() => null);
      if (step.capture && json?.id) vars[step.capture] = json.id;
      results.push({ name: step.name, method: step.method, path: sub(step.path), status: resp.status, expected: step.expect, ok: resp.status === step.expect });
    }
    res.json({ results, kept: keep });
  });

  r.get('/api/scim/resources', (_req: Request, res: Response) => {
    const users = listResources('User').map((u) => ({ ...u, groups: groupsOfUser(u.id).map((g) => g.data.displayName) }));
    res.json({ users, groups: listResources('Group') });
  });

  return r;
}

/** The public SCIM URL from the cloudflared quick tunnel (profile "tunnel"), if it is running. */
export async function tunnelInfo(): Promise<{ running: boolean; hostname?: string; scimUrl?: string }> {
  try {
    const resp = await fetch(`${cfg().cloudflaredMetricsUrl}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
    const j = (await resp.json()) as { hostname?: string };
    if (j.hostname) return { running: true, hostname: j.hostname, scimUrl: `https://${j.hostname}/scim/v2` };
  } catch {
    /* tunnel profile not running */
  }
  return { running: false };
}

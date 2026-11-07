import express, { Router, type Request, type Response } from 'express';
import { cfg } from './config.ts';
import { sessionIdentities, type Identity } from './identity.ts';
import { evaluate, getPolicy, setPolicy, ROLES, defaultPolicy } from './rbac.ts';
import { getSetting } from './settings.ts';
import { trace } from './trace.ts';
import { groupsOfUser, listResources } from './scim/store.ts';

type Subject = Pick<Identity, 'key' | 'protocol' | 'connection' | 'subject' | 'name' | 'roles' | 'groups'> & { label: string };

/** Everyone RBAC can be evaluated for: browser sessions, the last Kerberos principal, SCIM-provisioned users. */
export function rbacSubjects(req: Request): Subject[] {
  const out: Subject[] = sessionIdentities(req).map((i) => ({ key: i.key, protocol: i.protocol, connection: i.connection, subject: i.subject, name: i.name, roles: i.roles, groups: i.groups, label: `${i.name ?? i.subject} (${i.protocol.toUpperCase()} via ${i.connection})` }));
  const krb = getSetting<{ principal: string; roles: string[]; at: string } | null>('kerberos.lastIdentity', null);
  if (krb) out.push({ key: 'kerberos:last', protocol: 'kerberos', connection: 'krb-app', subject: krb.principal, name: krb.principal, roles: [], groups: [], label: `${krb.principal} (Kerberos, last SPNEGO login)` });
  for (const u of listResources('User')) {
    const roles = ((u.data.roles ?? []) as any[]).map((r) => (typeof r === 'string' ? r : r.value)).filter(Boolean);
    const groups = groupsOfUser(u.id).flatMap((g) => [g.id, g.data.displayName, g.data.externalId].filter(Boolean));
    out.push({ key: `scim:${u.id}`, protocol: 'scim', connection: 'scim', subject: u.data.userName, name: u.data.displayName ?? u.data.userName, roles, groups, label: `${u.data.userName} (SCIM-provisioned${u.data.active === false ? ', inactive' : ''})` });
  }
  return out;
}

function protectedPage(title: string, body: string, status: number) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 16px;color:#1f2937}
.card{border:1px solid #e5e7eb;border-radius:12px;padding:24px}.ok{color:#047857}.no{color:#b91c1c}code{background:#f3f4f6;padding:2px 6px;border-radius:4px}
a{color:#2563eb}</style></head><body><div class="card"><h1 class="${status === 200 ? 'ok' : 'no'}">${status} ${title}</h1>${body}</div>
<p><a href="/rbac">← RBAC playground</a></p></body></html>`;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function rbacRouter() {
  const r = Router();
  r.use('/api/rbac', express.json());

  r.get('/api/rbac/policy', (_req: Request, res: Response) => res.json({ policy: getPolicy(), roles: ROLES }));
  r.put('/api/rbac/policy', (req: Request, res: Response) => res.json({ policy: setPolicy(req.body?.policy ?? req.body) }));
  r.post('/api/rbac/policy/reset', (_req: Request, res: Response) => res.json({ policy: setPolicy(defaultPolicy()) }));

  r.get('/api/rbac/matrix', (req: Request, res: Response) => {
    const policy = getPolicy();
    const subjects = rbacSubjects(req);
    res.json({
      resources: policy.resources,
      rows: subjects.map((s) => ({ subject: s, decisions: policy.resources.map((resource) => evaluate(s, resource.id, policy)) })),
    });
  });

  // Enforced endpoint: returns 403 when the chosen identity lacks the role.
  r.get('/api/rbac/resource/:id', (req: Request, res: Response) => {
    const subjects = rbacSubjects(req);
    const key = String(req.query.identity ?? '');
    const s = subjects.find((x) => x.key === key) ?? subjects[0];
    if (!s) return res.status(401).json({ error: 'unauthenticated', reason: 'Nobody is signed in. Sign in with OIDC or SAML first (401 = who are you?, 403 = I know you, but no).' });
    const d = evaluate(s, String(req.params.id));
    trace({ protocol: 'rbac', connection: s.connection, step: 'rbac.decision', level: d.allowed ? 'success' : 'warn', summary: `${d.allowed ? 'ALLOW' : 'DENY'} ${s.name ?? s.subject} → ${d.resourceName}`, payload: { subject: s, decision: d } });
    res.status(d.allowed ? 200 : 403).json({ subject: s, decision: d, content: d.allowed ? `Welcome to the ${d.resourceName}. Secret of the day: ${d.resource}-${new Date().toISOString().slice(0, 10)}` : undefined });
  });

  // A "real" server-rendered protected page, as an app would serve it.
  r.get('/protected/:id', (req: Request, res: Response) => {
    const subjects = rbacSubjects(req).filter((s) => s.protocol === 'oidc' || s.protocol === 'saml');
    const s = subjects.find((x) => x.key === req.query.identity) ?? subjects[0];
    const policy = getPolicy();
    const resource = policy.resources.find((x) => x.id === req.params.id);
    if (!resource) return res.status(404).send(protectedPage('Not found', '<p>Unknown resource.</p>', 404));
    if (!s) {
      return res.status(401).send(protectedPage('Unauthorized', `<p>No one is signed in. <a href="${cfg().publicBaseUrl}/test/oidc">Sign in with OIDC</a> or <a href="${cfg().publicBaseUrl}/test/saml">SAML</a>.</p>`, 401));
    }
    const d = evaluate(s, resource.id, policy);
    trace({ protocol: 'rbac', connection: s.connection, step: 'rbac.decision', level: d.allowed ? 'success' : 'warn', summary: `${d.allowed ? 'ALLOW' : 'DENY'} ${s.name ?? s.subject} → ${d.resourceName} (server-rendered page)`, payload: { subject: s, decision: d } });
    const roles = d.effectiveRoles.map((e) => `<li><code>${esc(e.role)}</code> - from ${esc(e.source)}</li>`).join('') || '<li>(none)</li>';
    const body = `<p><b>${esc(s.label)}</b></p><p>${esc(d.reason)}</p><h3>Required (any of)</h3><p>${d.requiredAnyOf.map((x) => `<code>${esc(x)}</code>`).join(' ')}</p><h3>Effective roles</h3><ul>${roles}</ul>`;
    res.status(d.allowed ? 200 : 403).send(protectedPage(d.allowed ? `OK - ${esc(resource.name)}` : `Forbidden - ${esc(resource.name)}`, body, d.allowed ? 200 : 403));
  });

  return r;
}

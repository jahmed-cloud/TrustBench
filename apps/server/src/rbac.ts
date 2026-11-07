// Role-based access control shared by every protocol. Each decision explains itself:
// which roles were found, where each one came from, and which rule allowed or denied access.
import type { Identity } from './identity.ts';
import { getSetting, setSetting } from './settings.ts';
import { cfg } from './config.ts';

export type Resource = { id: string; name: string; description: string; anyOf: string[] };
export type Policy = {
  resources: Resource[];
  /** Group object ID / group name -> roles (Entra group claims, SAML group attribute, SCIM groups). */
  groupRoleMap: Record<string, string[]>;
  /** Kerberos principal -> roles (MIT Kerberos has no PAC, so authorization data is mapped by the service). */
  kerberosRoleMap: Record<string, string[]>;
};

export const ROLES = ['Lab.Admin', 'Lab.Editor', 'Lab.Viewer'];

export function defaultPolicy(): Policy {
  const realm = cfg().krb.realm;
  return {
    resources: [
      { id: 'viewer', name: 'Viewer area', description: 'Read-only dashboards. Any lab role may enter.', anyOf: ['Lab.Viewer', 'Lab.Editor', 'Lab.Admin'] },
      { id: 'editor', name: 'Editor area', description: 'Change content. Editors and admins.', anyOf: ['Lab.Editor', 'Lab.Admin'] },
      { id: 'admin', name: 'Admin area', description: 'Settings and user management. Admins only.', anyOf: ['Lab.Admin'] },
    ],
    groupRoleMap: {},
    kerberosRoleMap: Object.fromEntries(cfg().krb.users.map((u) => [`${u.name}@${realm}`, u.defaultRoles])),
  };
}

export function getPolicy(): Policy {
  const stored = getSetting<Policy | null>('rbac.policy', null);
  return stored ?? defaultPolicy();
}

export function setPolicy(p: Policy) {
  const clean: Policy = {
    resources: p.resources.map((r) => ({ id: String(r.id), name: String(r.name), description: String(r.description ?? ''), anyOf: r.anyOf.map(String) })),
    groupRoleMap: Object.fromEntries(Object.entries(p.groupRoleMap ?? {}).map(([k, v]) => [k.trim(), (v ?? []).map(String)])),
    kerberosRoleMap: Object.fromEntries(Object.entries(p.kerberosRoleMap ?? {}).map(([k, v]) => [k.trim(), (v ?? []).map(String)])),
  };
  setSetting('rbac.policy', clean);
  return clean;
}

export type RoleSource = { role: string; source: string };

export function effectiveRoles(identity: Pick<Identity, 'protocol' | 'roles' | 'groups' | 'subject'>, policy: Policy): RoleSource[] {
  const out: RoleSource[] = [];
  const add = (role: string, source: string) => {
    if (!out.some((r) => r.role === role && r.source === source)) out.push({ role, source });
  };
  const roleSource = identity.protocol === 'oidc' ? 'roles claim' : identity.protocol === 'saml' ? 'SAML role attribute' : identity.protocol === 'scim' ? 'SCIM roles attribute' : 'Kerberos role map';
  for (const r of identity.roles) add(r, roleSource);
  for (const g of identity.groups) for (const r of policy.groupRoleMap[g] ?? []) add(r, `group ${g} (group → role map)`);
  if (identity.protocol === 'kerberos') for (const r of policy.kerberosRoleMap[identity.subject] ?? []) add(r, 'Kerberos principal → role map');
  return out;
}

export type Decision = {
  resource: string;
  resourceName: string;
  allowed: boolean;
  requiredAnyOf: string[];
  effectiveRoles: RoleSource[];
  matched: string[];
  reason: string;
};

export function evaluate(identity: Pick<Identity, 'protocol' | 'roles' | 'groups' | 'subject' | 'name'>, resourceId: string, policy = getPolicy()): Decision {
  const resource = policy.resources.find((r) => r.id === resourceId);
  if (!resource) throw Object.assign(new Error(`Unknown resource ${resourceId}`), { status: 404 });
  const eff = effectiveRoles(identity, policy);
  const roles = [...new Set(eff.map((e) => e.role))];
  const matched = roles.filter((r) => resource.anyOf.includes(r));
  const who = identity.name ?? identity.subject;
  return {
    resource: resource.id,
    resourceName: resource.name,
    allowed: matched.length > 0,
    requiredAnyOf: resource.anyOf,
    effectiveRoles: eff,
    matched,
    reason: matched.length
      ? `ALLOW: ${who} holds ${matched.join(', ')} (from ${eff.filter((e) => matched.includes(e.role)).map((e) => e.source).join('; ')}).`
      : roles.length
        ? `DENY: ${who} has ${roles.join(', ')} but "${resource.name}" requires one of ${resource.anyOf.join(', ')}.`
        : `DENY: ${who} has no roles. Assign an app role (or map a group) and sign in again - roles are only refreshed when a new token/assertion is issued.`,
  };
}

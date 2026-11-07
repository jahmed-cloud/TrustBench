// Role model designer: roles, birthright rules (department → group → roles), and how each protocol carries them.
import { evaluate, getPolicy, setPolicy } from '../rbac.ts';
import { getSetting, setSetting } from '../settings.ts';
import { cfg } from '../config.ts';

export type RoleDef = { value: string; displayName: string; description: string };
export type BirthrightRule = { department: string; group: string; roles: string[] };
export type RoleModel = { roles: RoleDef[]; rules: BirthrightRule[] };

export const DEFAULT_MODEL: RoleModel = {
  roles: [
    { value: 'Lab.Admin', displayName: 'Lab Admin', description: 'Full access to the lab protected area.' },
    { value: 'Lab.Editor', displayName: 'Lab Editor', description: 'Editor area.' },
    { value: 'Lab.Viewer', displayName: 'Lab Viewer', description: 'Read-only area.' },
  ],
  rules: [
    { department: 'IT', group: 'lab-admins', roles: ['Lab.Admin'] },
    { department: 'Marketing', group: 'lab-editors', roles: ['Lab.Editor'] },
    { department: 'Sales', group: 'lab-viewers', roles: ['Lab.Viewer'] },
  ],
};

const SETTING = 'rolemodel';
const ROLE_RE = /^[A-Za-z][A-Za-z0-9._-]{1,63}$/;
const GROUP_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

export function getRoleModel(): RoleModel {
  return getSetting<RoleModel | null>(SETTING, null) ?? DEFAULT_MODEL;
}

/** Validates and normalizes a role model from the page. Throws 400 with every problem listed. */
export function validateModel(input: any): RoleModel {
  const errors: string[] = [];
  const roles: RoleDef[] = (Array.isArray(input?.roles) ? input.roles : []).map((r: any) => ({ value: String(r?.value ?? '').trim(), displayName: String(r?.displayName ?? '').trim() || String(r?.value ?? ''), description: String(r?.description ?? '').trim() }));
  const values = roles.map((r) => r.value);
  if (!roles.length) errors.push('Define at least one role.');
  for (const r of roles) if (!ROLE_RE.test(r.value)) errors.push(`Role "${r.value}": use letters, digits, dots, dashes (e.g. Lab.Auditor).`);
  if (new Set(values).size !== values.length) errors.push('Role values must be unique.');
  const rules: BirthrightRule[] = (Array.isArray(input?.rules) ? input.rules : []).map((r: any) => ({ department: String(r?.department ?? '').trim(), group: String(r?.group ?? '').trim().toLowerCase(), roles: (Array.isArray(r?.roles) ? r.roles : []).map(String) }));
  for (const r of rules) {
    if (!r.department) errors.push('Every rule needs a department.');
    if (!GROUP_RE.test(r.group)) errors.push(`Group "${r.group}": lowercase letters, digits and dashes (e.g. lab-auditors).`);
    for (const x of r.roles) if (!values.includes(x)) errors.push(`Rule ${r.department}: role ${x} is not defined.`);
  }
  const depts = rules.map((r) => r.department.toLowerCase());
  if (new Set(depts).size !== depts.length) errors.push('Each department can have one rule.');
  if (errors.length) throw Object.assign(new Error(errors.join(' ')), { status: 400 });
  return { roles, rules };
}

export function saveRoleModel(input: unknown) {
  const m = validateModel(input);
  setSetting(SETTING, m);
  return m;
}

export const ruleFor = (m: RoleModel, department: string) => m.rules.find((r) => r.department.toLowerCase() === department.toLowerCase());

export function entraGroupIds(): Record<string, string> {
  return getSetting<Record<string, string>>('rolemodel.entraGroups', {});
}

/**
 * Writes the model into the TrustBench RBAC policy: group → role entries for every rule (group names for
 * Keycloak / SAML / SCIM groups, object IDs for Entra groups claims) and, optionally, the resource → role matrix.
 */
export function applyToPolicy(m: RoleModel, resources?: Record<string, string[]>) {
  const policy = getPolicy();
  const values = m.roles.map((r) => r.value);
  if (resources) policy.resources = policy.resources.map((r) => (resources[r.id] ? { ...r, anyOf: resources[r.id]!.filter((x) => values.includes(x)) } : r));
  const ids = entraGroupIds();
  for (const rule of m.rules) {
    policy.groupRoleMap[rule.group] = rule.roles;
    if (ids[rule.group]) policy.groupRoleMap[ids[rule.group]!] = rule.roles;
  }
  return setPolicy(policy);
}

/** What a user in this department gets, and how every protocol carries it. */
export function preview(m: RoleModel, department: string) {
  const rule = ruleFor(m, department);
  const roles = rule?.roles ?? [];
  const group = rule?.group ?? '(no birthright group)';
  const gid = rule ? entraGroupIds()[rule.group] : undefined;
  const realm = cfg().krb.realm;
  const policy = getPolicy();
  const attr = (name: string, values: string[]) => `<Attribute Name="${name}">\n${values.map((v) => `  <AttributeValue>${v}</AttributeValue>`).join('\n') || '  <!-- no values: attribute omitted -->'}\n</Attribute>`;
  return {
    department,
    group,
    roles,
    carriers: [
      {
        protocol: 'oidc',
        idp: 'Entra ID',
        where: 'ID token and access token',
        sample: { roles, groups: [gid ?? `<object ID of "TrustBench ${group}">`] },
        note: 'App role assignments become the roles claim (direct, or through the group with Entra ID P1). The groups claim carries group object IDs, not names; TrustBench maps them with the group → role map.',
      },
      {
        protocol: 'oidc',
        idp: 'Keycloak',
        where: 'ID token and access token',
        sample: { roles, groups: [group] },
        note: 'Realm roles, including those inherited from groups, go into the top-level roles claim through the "roles" mapper. The groups claim carries group names.',
      },
      {
        protocol: 'saml',
        idp: 'Entra ID',
        where: 'AttributeStatement',
        sample: attr('http://schemas.microsoft.com/ws/2008/06/identity/claims/role', roles),
        note: 'Entra sends assigned app roles as the role claim. Add a group claim on the enterprise app to send groups too.',
      },
      {
        protocol: 'saml',
        idp: 'Keycloak',
        where: 'AttributeStatement',
        sample: `${attr('Role', roles)}\n${attr('groups', [group])}`,
        note: 'The role list mapper sends one Role value per role; the group mapper sends group names.',
      },
      {
        protocol: 'scim',
        idp: 'Provisioning',
        where: 'User resource',
        sample: { userName: `jordan@${department.toLowerCase()}.example`, active: true, 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department }, roles: roles.map((value) => ({ value, primary: false })), groups: [{ display: group }] },
        note: 'Entra only sends roles with an AppRoleAssignmentsComplex attribute mapping. Group membership arrives as PATCH requests on the Group resource.',
      },
      {
        protocol: 'kerberos',
        idp: 'MIT KDC',
        where: 'Service-side map',
        sample: { [`jordan@${realm}`]: roles },
        note: 'MIT Kerberos tickets carry no group data (no PAC), so the service maps the principal to roles. With Active Directory the PAC would carry group SIDs instead.',
      },
    ],
    decisions: policy.resources.map((r) => evaluate({ protocol: 'oidc', roles, groups: [], subject: 'preview', name: `A ${department} user` }, r.id, policy)),
  };
}

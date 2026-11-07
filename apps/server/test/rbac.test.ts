import { beforeAll, describe, expect, it } from 'vitest';
import { setupTestEnv } from './helpers.ts';
import { defaultPolicy, evaluate, setPolicy } from '../src/rbac.ts';
import { normalizeOidc, normalizeSaml } from '../src/identity.ts';
import { lookupAadsts } from '../src/dictionaries/aadsts.ts';
import { lookupKrb } from '../src/dictionaries/krb.ts';
import { inspectJwt } from '../src/tools/jwt.ts';
import { redact } from '../src/trace.ts';

describe('identity normalization', () => {
  it('maps Entra ID token claims', () => {
    const n = normalizeOidc('entra', 'entra', { sub: 's1', oid: 'o1', name: 'Alex', preferred_username: 'alex@contoso.example', roles: ['Lab.Editor'], groups: ['g1'] });
    expect(n).toMatchObject({ subject: 's1', name: 'Alex', email: 'alex@contoso.example', roles: ['Lab.Editor'], groups: ['g1'], groupsOverage: false });
  });

  it('detects groups overage', () => {
    const n = normalizeOidc('entra', 'entra', { sub: 's', _claim_names: { groups: 'src1' }, _claim_sources: {} });
    expect(n.groupsOverage).toBe(true);
    expect(n.notes[0]).toMatch(/overage/i);
  });

  it('maps Entra SAML attributes', () => {
    const n = normalizeSaml('entra', 'entra-saml', { roleAttribute: '', groupAttribute: '' } as any, {
      nameID: 'alex@contoso.example',
      attributes: {
        'http://schemas.microsoft.com/ws/2008/06/identity/claims/role': ['Lab.Admin', 'Lab.Viewer'],
        'http://schemas.microsoft.com/identity/claims/displayname': 'Alex W',
        'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress': 'alex@contoso.example',
      },
    });
    expect(n.roles).toEqual(['Lab.Admin', 'Lab.Viewer']);
    expect(n.name).toBe('Alex W');
    expect(n.email).toBe('alex@contoso.example');
  });
});

describe('RBAC evaluator', () => {
  beforeAll(() => setupTestEnv());

  it('allows by role claim and explains', () => {
    const d = evaluate({ protocol: 'oidc', roles: ['Lab.Editor'], groups: [], subject: 'x', name: 'Alex' }, 'editor');
    expect(d.allowed).toBe(true);
    expect(d.reason).toMatch(/ALLOW.*Lab\.Editor.*roles claim/);
  });

  it('denies with the required roles listed', () => {
    const d = evaluate({ protocol: 'saml', roles: ['Lab.Viewer'], groups: [], subject: 'x', name: 'Alex' }, 'admin');
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/requires one of Lab\.Admin/);
  });

  it('denies users with no roles with a hint about re-signing in', () => {
    expect(evaluate({ protocol: 'oidc', roles: [], groups: [], subject: 'x' }, 'viewer').reason).toMatch(/sign in again/);
  });

  it('maps groups and Kerberos principals to roles', () => {
    const p = defaultPolicy();
    p.groupRoleMap = { 'group-oid-1': ['Lab.Admin'] };
    setPolicy(p);
    const viaGroup = evaluate({ protocol: 'oidc', roles: [], groups: ['group-oid-1'], subject: 'x' }, 'admin');
    expect(viaGroup.allowed).toBe(true);
    expect(viaGroup.effectiveRoles[0]!.source).toMatch(/group group-oid-1/);
    expect(evaluate({ protocol: 'kerberos', roles: [], groups: [], subject: 'alice@LAB.LOCAL' }, 'admin').allowed).toBe(true);
    expect(evaluate({ protocol: 'kerberos', roles: [], groups: [], subject: 'bob@LAB.LOCAL' }, 'admin').allowed).toBe(false);
    expect(evaluate({ protocol: 'kerberos', roles: [], groups: [], subject: 'bob@LAB.LOCAL' }, 'viewer').allowed).toBe(true);
  });
});

describe('error dictionaries', () => {
  it('finds AADSTS codes inside error_description', () => {
    expect(lookupAadsts('AADSTS50011: The redirect URI ... Trace ID: x')?.title).toMatch(/Redirect URI/);
    expect(lookupAadsts('AADSTS50105: Your administrator has configured...')?.tags).toContain('rbac');
    expect(lookupAadsts('AADSTS999999: something')?.title).toMatch(/Unlisted/);
    expect(lookupAadsts('no code here')).toBeUndefined();
  });

  it('matches MIT Kerberos messages', () => {
    expect(lookupKrb('kvno: Server not found in Kerberos database while getting credentials')[0]!.code).toMatch(/S_PRINCIPAL_UNKNOWN/);
    expect(lookupKrb('kinit: Clock skew too great while getting initial credentials')[0]!.code).toMatch(/SKEW/);
    expect(lookupKrb('Request ticket server HTTP/krb-app.lab.local@LAB.LOCAL kvno 3 not found in keytab; keytab is likely out of date')[0]!.code).toMatch(/BADKEYVER/);
  });
});

describe('tools', () => {
  it('decodes a JWT and flags Graph tokens', async () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const tok = `${enc({ alg: 'RS256', typ: 'JWT', nonce: 'abc' })}.${enc({ aud: '00000003-0000-0000-c000-000000000000', scp: 'User.Read', exp: Math.floor(Date.now() / 1000) + 600 })}.c2ln`;
    const out = await inspectJwt(tok);
    expect(out.notes.join(' ')).toMatch(/Microsoft Graph/);
    expect(out.explained.find((c) => c.name === 'scp')?.meaning).toMatch(/Delegated/);
  });

  it('redacts secrets for export', () => {
    const r: any = redact({ client_secret: 'abcdefghijklmnopqrstuvwxyz', nested: { access_token: 'eyJhbGciOi.eyJzdWIiOi.sig', ok: 'visible' } });
    expect(r.client_secret).toMatch(/redacted/);
    expect(r.nested.access_token).toMatch(/redacted/);
    expect(r.nested.ok).toBe('visible');
  });
});

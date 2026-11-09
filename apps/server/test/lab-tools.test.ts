// Role model designer, flow designer and sign-in debugger: pure logic, no IdP needed.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestEnv } from './helpers.ts';
import { DEFAULT_MODEL, applyToPolicy, preview, validateModel } from '../src/jml/rolemodel.ts';
import { defaultPolicy, getPolicy, setPolicy } from '../src/rbac.ts';
import { setSetting } from '../src/settings.ts';
import { recommend, type AppType } from '../src/flows.ts';
import { analyze, detectKind } from '../src/debugger.ts';
import { trace } from '../src/trace.ts';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const unsignedJwt = (claims: Record<string, unknown>) => `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(claims)}.`;

beforeAll(() => setupTestEnv());

// ---------------------------------------------------------------- role model

describe('role model', () => {
  beforeEach(() => {
    setPolicy(defaultPolicy());
    setSetting('rolemodel.entraGroups', null);
  });

  it('lists every problem in one error', () => {
    const bad = {
      roles: [{ value: 'Lab.Admin' }, { value: '9bad role' }],
      rules: [
        { department: 'IT', group: 'Lab Admins', roles: ['Lab.Admin'] },
        { department: 'it', group: 'lab-it', roles: ['Lab.Missing'] },
      ],
    };
    let err: any;
    try {
      validateModel(bad);
    } catch (e) {
      err = e;
    }
    expect(err?.status).toBe(400);
    expect(err.message).toMatch(/Role "9bad role"/);
    expect(err.message).toMatch(/Group "lab admins"/);
    expect(err.message).toMatch(/role Lab.Missing is not defined/);
    expect(err.message).toMatch(/one rule/);
  });

  it('normalises a valid model', () => {
    const m = validateModel({ roles: [{ value: 'Lab.Auditor' }], rules: [{ department: ' Finance ', group: 'LAB-AUDITORS', roles: ['Lab.Auditor'] }] });
    expect(m).toEqual({ roles: [{ value: 'Lab.Auditor', displayName: 'Lab.Auditor', description: '' }], rules: [{ department: 'Finance', group: 'lab-auditors', roles: ['Lab.Auditor'] }] });
  });

  it('writes group → role entries by name and by Entra group object ID, and the resource matrix', () => {
    setSetting('rolemodel.entraGroups', { 'lab-editors': 'gid-editors' });
    applyToPolicy(DEFAULT_MODEL, { admin: ['Lab.Admin', 'Not.A.Role'] });
    const p = getPolicy();
    expect(p.groupRoleMap['lab-editors']).toEqual(['Lab.Editor']);
    expect(p.groupRoleMap['gid-editors']).toEqual(['Lab.Editor']);
    expect(p.groupRoleMap['lab-admins']).toEqual(['Lab.Admin']);
    expect(p.resources.find((r) => r.id === 'admin')!.anyOf).toEqual(['Lab.Admin']); // unknown roles dropped
  });

  it('previews what a department gets in every protocol, and the access decisions', () => {
    const v = preview(DEFAULT_MODEL, 'marketing');
    expect(v.roles).toEqual(['Lab.Editor']);
    expect(v.group).toBe('lab-editors');
    expect(v.carriers.map((c) => `${c.protocol}/${c.idp}`)).toEqual(['oidc/Entra ID', 'oidc/Keycloak', 'saml/Entra ID', 'saml/Keycloak', 'scim/Provisioning', 'kerberos/MIT KDC']);
    expect(String(v.carriers[2]!.sample)).toContain('<AttributeValue>Lab.Editor</AttributeValue>');
    expect(Object.fromEntries(v.decisions.map((d) => [d.resource, d.allowed]))).toEqual({ viewer: true, editor: true, admin: false });

    const none = preview(DEFAULT_MODEL, 'Legal');
    expect(none.roles).toEqual([]);
    expect(none.group).toBe('(no birthright group)');
    expect(none.decisions.every((d) => !d.allowed)).toBe(true);
  });
});

// ---------------------------------------------------------------- flow designer

describe('flow designer', () => {
  const cases: Array<[AppType, string, RegExp]> = [
    ['web', 'OIDC', /Authorization code \+ PKCE, confidential/],
    ['spa', 'OIDC', /public client \(SPA/],
    ['mobile', 'OIDC', /system browser or broker/],
    ['device', 'OAuth 2.0', /device code/],
    ['daemon', 'OAuth 2.0', /Client credentials/],
    ['api', 'OAuth 2.0', /Validate bearer/],
    ['legacy', 'SAML 2.0', /SP-initiated/],
    ['windows', 'Kerberos', /SPNEGO/],
  ];
  it.each(cases)('%s → %s', (appType, protocol, grant) => {
    const r = recommend({ appType, audience: 'workforce', needs: ['signin'] });
    expect(r.protocol).toBe(protocol);
    expect(r.grant).toMatch(grant);
    expect(r.sequence.length).toBeGreaterThan(1);
    for (const s of r.sequence) {
      expect(r.actors, `${appType}: ${s.from} → ${s.to}`).toContain(s.from);
      expect(r.actors, `${appType}: ${s.from} → ${s.to}`).toContain(s.to);
    }
  });

  it('warns against implicit and ROPC for a web app', () => {
    const avoid = recommend({ appType: 'web' }).avoid.map((x) => x.flow).join(' ');
    expect(avoid).toMatch(/Implicit/);
    expect(avoid).toMatch(/ROPC/);
  });

  it('adds the API call once, from the client, when the app calls an API', () => {
    const mobile = recommend({ appType: 'mobile', needs: ['callApi'] });
    expect(mobile.actors).toContain('API');
    expect(mobile.sequence.filter((s) => s.to === 'API')).toEqual([expect.objectContaining({ from: 'App' })]);
    // The SPA flow already calls the API: asking for callApi must not add a second call or actor.
    const spaBase = recommend({ appType: 'spa' }).sequence.filter((s) => s.to === 'API').length;
    const spa = recommend({ appType: 'spa', needs: ['callApi'] });
    expect(spa.sequence.filter((s) => s.to === 'API')).toHaveLength(Math.max(1, spaBase));
    expect(spa.actors.filter((a) => a === 'API')).toHaveLength(1);
  });

  it('adds role, provisioning and multi-tenant advice', () => {
    const r = recommend({ appType: 'web', audience: 'multitenant', needs: ['roles', 'provisioning'] });
    expect(r.entra.join(' ')).toMatch(/AzureADMultipleOrgs/);
    expect(r.extras.join(' ')).toMatch(/app roles over groups/);
    expect(r.test.map((t) => t.to)).toEqual(expect.arrayContaining(['/rbac', '/lifecycle', '/scim-lab']));
  });

  it('requires an app type', () => {
    expect(() => recommend({} as any)).toThrow(/appType/);
  });
});

// ---------------------------------------------------------------- sign-in debugger

describe('sign-in debugger', () => {
  it('detects what was pasted', () => {
    expect(detectKind('#42')).toBe('event');
    expect(detectKind(unsignedJwt({ sub: 'x' }))).toBe('jwt');
    expect(detectKind('<samlp:Response ID="x"/>')).toBe('saml');
    expect(detectKind('https://localhost:8443/oidc/entra/callback?code=x')).toBe('url');
    expect(detectKind('AADSTS50011: The redirect URI does not match')).toBe('aadsts');
    expect(detectKind('kinit: KDC_ERR_PREAUTH_FAILED')).toBe('kerberos');
    expect(detectKind('something odd happened')).toBe('text');
  });

  it('explains an AADSTS error page and links to the fix', async () => {
    const a = await analyze("AADSTS50011: The redirect URI 'https://localhost:8443/oidc/entra/callbak' specified in the request does not match. Correlation ID: 0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7");
    expect(a.findings[0]).toMatchObject({ id: 'AADSTS50011', status: 'fail', link: { to: '/entra?tab=settings' } });
    expect(a.correlationId).toBe('0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7');
  });

  it('explains Conditional Access blocks and CAE claims challenges', async () => {
    const blocked = await analyze('AADSTS53003: Access has been blocked by Conditional Access policies. The access policy does not allow token issuance.');
    expect(blocked.findings[0]).toMatchObject({ id: 'AADSTS53003', status: 'fail' });
    const tracked = await analyze('AADSTS530036: The refresh token is invalid due to authentication flow checks by Conditional Access.');
    expect(tracked.findings[0]!.id).toBe('AADSTS530036');
    expect(tracked.findings[0]!.label).toMatch(/authentication flows policy/);
    const cae = await analyze('www-authenticate: Bearer realm="", authorization_uri="https://login.microsoftonline.com/common/oauth2/authorize", error="insufficient_claims", claims="eyJhY2Nlc3NfdG9rZW4iOnt9fQ=="');
    expect(cae.findings.map((f) => f.label)).toContain('Claims challenge (CAE or authentication context)');
  });

  it('explains an error callback', async () => {
    const a = await analyze('https://localhost:8443/oidc/entra/callback?error=access_denied&error_description=AADSTS50105%3A+The+signed+in+user+is+not+assigned+to+a+role');
    expect(a.summary).toBe('Error response: access_denied');
    expect(a.findings.map((f) => f.id)).toEqual(expect.arrayContaining(['error', 'AADSTS50105', 'access_denied']));
  });

  it('flags a weak authorize request (implicit, no PKCE, no openid)', async () => {
    const a = await analyze('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=unknown&response_type=token&scope=User.Read&redirect_uri=https://localhost:8443/cb');
    const by = Object.fromEntries(a.findings.map((f) => [f.id, f.status]));
    expect(by).toMatchObject({ client: 'warn', rt: 'warn', scope: 'fail', pkce: 'warn', state: 'warn', redirect: 'pass' });
  });

  it('checks a token: unsigned and expired', async () => {
    const now = Math.floor(Date.now() / 1000);
    const a = await analyze(unsignedJwt({ iss: 'https://idp.example/', aud: 'client-1', nonce: 'n', exp: now - 600, iat: now - 4200, sub: 's' }));
    const by = Object.fromEntries(a.findings.map((f) => [f.id, f]));
    expect(by.alg!.status).toBe('fail');
    expect(by.exp!.status).toBe('fail');
    expect(by.iss!.status).toBe('fail');
    expect(by.kind!.detail).toBe('ID token');
    expect(by.sig).toBeUndefined(); // no signature check for alg=none
  });

  it('accepts a good callback and analyses a trace event by number', async () => {
    const ok = await analyze('https://localhost:8443/oidc/entra/callback?code=abc&state=xyz&session_state=s');
    expect(ok.findings.every((f) => f.status !== 'fail')).toBe(true);

    const ev = trace({ protocol: 'oidc', connection: 'entra', step: 'oidc.callback', level: 'error', summary: 'Token request failed: invalid_client AADSTS7000215: Invalid client secret provided.' });
    const a = await analyze(`#${ev.id}`);
    expect(a.kind).toBe('event');
    expect(a.findings.map((f) => f.id)).toEqual(expect.arrayContaining(['event', 'AADSTS7000215', 'invalid_client']));
  });

  it('refuses empty input', async () => {
    await expect(analyze('  ')).rejects.toMatchObject({ status: 400 });
  });
});

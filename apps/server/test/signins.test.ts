// Entra sign-in logs in the debugger: Graph beta, report-only results, auth methods, and what is hidden without a CA read permission.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestEnv } from './helpers.ts';
import { FAKE, createFakeGraph } from './fake-graph.ts';
import { setGraphTransport } from '../src/entra-admin/graph.ts';
import { setAdminSessionForTests } from '../src/entra-admin/auth.ts';
import { entraSignIns, mapSignIn } from '../src/debugger.ts';

const SIGN_IN = {
  id: 's1',
  createdDateTime: '2026-11-09T10:00:00Z',
  userPrincipalName: 'tb-viewer@contoso.example',
  appDisplayName: 'TrustBench - web',
  appId: '0a1b2c3d-0000-4000-8000-00000000abcd',
  correlationId: 'c0ffee00-0000-4000-8000-000000000001',
  status: { errorCode: 53003, failureReason: 'Access has been blocked by Conditional Access policies.' },
  conditionalAccessStatus: 'failure',
  authenticationRequirement: 'multiFactorAuthentication',
  authenticationProtocol: 'deviceCode',
  originalTransferMethod: 'deviceCodeFlow',
  authenticationDetails: [
    { authenticationMethod: 'Password', succeeded: true, authenticationStepResultDetail: 'Correct password' },
    { authenticationMethod: 'Previously satisfied', succeeded: true },
    { authenticationMethod: 'Passkey (Microsoft Authenticator)', authenticationMethodDetail: '', succeeded: true, authenticationStepResultDetail: 'MFA completed in Azure AD' },
  ],
  authenticationContextClassReferences: [{ id: 'c1', detail: 'required' }],
  sessionLifetimePolicies: [{ expirationRequirement: 'signInFrequencyPeriodicReauthentication', detail: '' }],
  appliedConditionalAccessPolicies: [
    { displayName: 'Disabled policy', result: 'notEnabled', enforcedGrantControls: [] },
    { displayName: 'TB - block device code', result: 'failure', enforcedGrantControls: ['Block'], enforcedSessionControls: [], conditionsNotSatisfied: 'none' },
    { displayName: 'TB - phishing-resistant MFA', result: 'reportOnlyFailure', enforcedGrantControls: [], authenticationStrength: { displayName: 'Phishing-resistant MFA' }, conditionsNotSatisfied: 'none' },
    { displayName: 'TB - only from the office', result: 'notApplied', enforcedGrantControls: [], conditionsNotSatisfied: 'location' },
  ],
};

/** A sign-in that reused the browser session: MFA "previously satisfied", and the empty CA list Graph sends without the permission. */
const SESSION_SIGN_IN = {
  ...SIGN_IN,
  id: 's2',
  status: { errorCode: 0 },
  conditionalAccessStatus: 'notApplied',
  authenticationDetails: [{ authenticationMethod: 'Previously satisfied', succeeded: true, authenticationStepResultDetail: 'First factor requirement satisfied by claim in the token' }],
  appliedConditionalAccessPolicies: [],
};

describe('sign-in log mapping', () => {
  it('keeps every evaluated policy (report-only included), drops disabled ones, and shows the auth strength', () => {
    const m = mapSignIn(SIGN_IN);
    expect(m.caHidden).toBe(false);
    expect(m.appliedConditionalAccessPolicies.map((p) => [p.displayName, p.result])).toEqual([
      ['TB - block device code', 'failure'],
      ['TB - phishing-resistant MFA', 'reportOnlyFailure'],
      ['TB - only from the office', 'notApplied'],
    ]);
    expect(m.appliedConditionalAccessPolicies[1]!.authenticationStrength).toBe('Phishing-resistant MFA');
    expect(m.appliedConditionalAccessPolicies[2]!.conditionsNotSatisfied).toBe('location');
    expect(m.appliedConditionalAccessPolicies[0]!.conditionsNotSatisfied).toBeUndefined();
  });

  it('lists the methods actually used, the protocol and the auth context', () => {
    const m = mapSignIn(SIGN_IN);
    expect(m.authMethods.map((a) => a.method)).toEqual(['Password', 'Passkey (Microsoft Authenticator)']);
    expect(m.authMethods[1]!.detail).toBeUndefined();
    expect(m.previouslySatisfied).toBe(true);
    expect(m.authenticationProtocol).toBe('deviceCode');
    expect(m.originalTransferMethod).toBe('deviceCodeFlow');
    expect(m.authenticationContexts).toEqual(['c1 (required)']);
    expect(m.sessionLifetime).toEqual(['signInFrequencyPeriodicReauthentication']);
    expect(m.explanation?.title).toMatch(/Conditional Access/);
  });

  it('marks the policy list as hidden when Graph leaves it out (no CA read permission or role)', () => {
    const { appliedConditionalAccessPolicies: _gone, ...withoutCa } = SIGN_IN;
    const m = mapSignIn({ ...withoutCa, originalTransferMethod: 'none' });
    expect(m.caHidden).toBe(true);
    expect(m.appliedConditionalAccessPolicies).toEqual([]);
    expect(m.originalTransferMethod).toBeUndefined();
  });
});

describe('sign-in logs through Graph', () => {
  const seen: Array<{ url: string; prefer: string | null }> = [];

  beforeAll(() => {
    setupTestEnv();
    const fake = createFakeGraph({ signIns: [SIGN_IN, SESSION_SIGN_IN] });
    const spy: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.push({ url, prefer: new Headers(init?.headers).get('prefer') });
      return fake.fetch(input, init);
    };
    setGraphTransport({ fetch: spy, sleep: async () => undefined, token: async () => FAKE.token, replicationWaitMs: 0 });
  });

  afterAll(() => {
    setGraphTransport(null);
    setAdminSessionForTests(null);
  });

  it('needs a signed-in admin with AuditLog.Read.All', async () => {
    setAdminSessionForTests(null);
    await expect(entraSignIns({})).rejects.toMatchObject({ status: 401 });
    setAdminSessionForTests({ tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'x', scopes: ['Application.ReadWrite.All'] });
    await expect(entraSignIns({})).rejects.toMatchObject({ status: 403 });
  });

  it('reads Graph beta with the header that returns report-only results, and says whether CA details are readable', async () => {
    setAdminSessionForTests({ tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'x', scopes: ['AuditLog.Read.All'] });
    const without = await entraSignIns({ appId: '0a1b2c3d-0000-4000-8000-00000000abcd' });
    expect(without.canReadCa).toBe(false);
    expect(without.signIns).toHaveLength(2);
    // A list Graph did send is real data; an empty one without the permission proves nothing (seen on a real tenant).
    expect(without.signIns.map((x) => x.caHidden)).toEqual([false, true]);
    expect(without.signIns[1]!.previouslySatisfied).toBe(true);
    expect(without.signIns[1]!.authMethods).toEqual([]);
    const call = seen.at(-1)!;
    expect(call.url).toMatch(/^https:\/\/graph\.microsoft\.com\/beta\/auditLogs\/signIns\?/);
    expect(decodeURIComponent(call.url)).toContain("appId eq '0a1b2c3d-0000-4000-8000-00000000abcd'");
    expect(call.prefer).toBe('include-unknown-enum-members');

    setAdminSessionForTests({ tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'x', scopes: ['AuditLog.Read.All', 'Policy.Read.ConditionalAccess'] });
    expect((await entraSignIns({})).canReadCa).toBe(true);

    // The Azure CLI token: Directory.AccessAsUser.All reads the logs but does not unlock Conditional Access details.
    setAdminSessionForTests({ tenantId: FAKE.tenantId, userId: FAKE.me.id, upn: FAKE.me.userPrincipalName, accessToken: 'x', scopes: ['Directory.AccessAsUser.All'] });
    expect((await entraSignIns({})).canReadCa).toBe(false);
  });

  it('strips anything but a GUID from the correlation ID filter', async () => {
    await entraSignIns({ correlationId: "c0ffee00-0000-4000-8000-000000000001' or 1 eq 1" });
    const url = decodeURIComponent(seen.at(-1)!.url);
    expect(url).toContain("correlationId eq 'c0ffee00-0000-4000-8000-0000000000011e1'");
    expect(url).not.toContain(' or ');
  });
});

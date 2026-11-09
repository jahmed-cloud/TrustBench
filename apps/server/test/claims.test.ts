// Claims requests, the cp1 client capability, and parsing CAE claims challenges.
import { describe, expect, it } from 'vitest';
import { CP1, mergeClaims, parseClaimsChallenge } from '../src/oidc/claims.ts';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

describe('mergeClaims', () => {
  it('adds cp1 to an empty claims parameter', () => {
    expect(JSON.parse(mergeClaims(undefined, CP1))).toEqual({ access_token: { xms_cc: { values: ['cp1'] } } });
    expect(JSON.parse(mergeClaims('  ', CP1))).toEqual({ access_token: { xms_cc: { values: ['cp1'] } } });
  });

  it('keeps the claims already requested, per token type', () => {
    const challenge = '{"access_token":{"nbf":{"essential":true,"value":"1731150000"}},"id_token":{"auth_time":{"essential":true}}}';
    expect(JSON.parse(mergeClaims(challenge, CP1))).toEqual({
      access_token: { nbf: { essential: true, value: '1731150000' }, xms_cc: { values: ['cp1'] } },
      id_token: { auth_time: { essential: true } },
    });
  });

  it('refuses claims that are not a JSON object', () => {
    expect(() => mergeClaims('{not json', CP1)).toThrow();
    expect(() => mergeClaims('["a"]', CP1)).toThrow(/JSON object/);
  });
});

describe('parseClaimsChallenge', () => {
  it('decodes a CAE challenge from Graph', () => {
    const claims = { access_token: { nbf: { essential: true, value: '1731150000' } } };
    const c = parseClaimsChallenge(`Bearer realm="", authorization_uri="https://login.microsoftonline.com/common/oauth2/authorize", client_id="00000003-0000-0000-c000-000000000000", error="insufficient_claims", claims="${b64(claims)}"`);
    expect(c).toMatchObject({ error: 'insufficient_claims', authorizationUri: 'https://login.microsoftonline.com/common/oauth2/authorize', realm: '' });
    expect(JSON.parse(c!.claims!)).toEqual(claims);
  });

  it('ignores ordinary 401s and non-Bearer schemes', () => {
    expect(parseClaimsChallenge(null)).toBeNull();
    expect(parseClaimsChallenge('Bearer realm=""')).toBeNull();
    expect(parseClaimsChallenge('Basic realm="x", error="invalid_token"')).toBeNull();
  });

  it('keeps the error when the claims are not valid base64 JSON', () => {
    const c = parseClaimsChallenge('Bearer error="insufficient_claims", claims="%%%"');
    expect(c?.error).toBe('insufficient_claims');
    expect(c?.claims).toBeUndefined();
    expect(c?.claimsBase64).toBe('%%%');
  });
});

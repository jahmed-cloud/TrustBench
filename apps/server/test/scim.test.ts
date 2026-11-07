import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPath, setupTestEnv, startApp } from './helpers.ts';
import { matches, parseFilter } from '../src/scim/filter.ts';
import { applyPatch } from '../src/scim/patch.ts';

describe('SCIM filter', () => {
  const user = { userName: 'Alex@Contoso.example', active: true, emails: [{ type: 'work', value: 'a@x' }], 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'IT' } };
  it.each([
    ['userName eq "alex@contoso.example"', true],
    ['userName eq "bob"', false],
    ['emails.value co "@x"', true],
    ['emails[type eq "work"]', false],
    ['active eq true and userName sw "alex"', true],
    ['active eq false or userName ew ".example"', true],
    ['not (active eq true)', false],
    ['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department eq "it"', true],
    ['title pr', false],
  ])('%s → %s', (f, expected) => {
    if (f.includes('[')) return expect(() => parseFilter(f)).toThrow();
    expect(matches(user, parseFilter(f))).toBe(expected);
  });

  it('rejects garbage', () => {
    expect(() => parseFilter('userName zz "x"')).toThrow(/operator/);
    expect(() => parseFilter('userName eq "unterminated')).toThrow(/Unterminated/);
  });
});

describe('SCIM PATCH', () => {
  it('handles Entra-style operations', () => {
    const u: any = { userName: 'a', active: true, emails: [{ type: 'work', value: 'old' }] };
    applyPatch(u, [
      { op: 'Replace', path: 'active', value: 'False' },
      { op: 'Add', path: 'emails[type eq "work"].value', value: 'new' },
      { op: 'Add', path: 'name.givenName', value: 'Alex' },
      { op: 'replace', value: { displayName: 'Alex', 'name.familyName': 'W' } },
      { op: 'Add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:manager', value: 'm1' },
    ]);
    expect(u.active).toBe(false);
    expect(u.emails).toEqual([{ type: 'work', value: 'new' }]);
    expect(u.name).toEqual({ givenName: 'Alex', familyName: 'W' });
    expect(u.displayName).toBe('Alex');
    expect(u['urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'].manager).toEqual({ value: 'm1' });
  });

  it('adds and removes group members', () => {
    const g: any = { displayName: 'G', members: [] };
    applyPatch(g, [{ op: 'Add', path: 'members', value: [{ value: 'u1' }, { value: 'u2' }] }]);
    applyPatch(g, [{ op: 'Add', path: 'members', value: [{ value: 'u1' }] }]);
    expect(g.members.map((m: any) => m.value)).toEqual(['u1', 'u2']);
    applyPatch(g, [{ op: 'Remove', path: 'members[value eq "u1"]' }]);
    applyPatch(g, [{ op: 'Remove', path: 'members', value: [{ value: 'u2' }] }]);
    expect(g.members).toEqual([]);
  });

  it('rejects unknown ops', () => {
    expect(() => applyPatch({}, [{ op: 'move', path: 'x' }])).toThrow(/Unsupported/);
    expect(() => applyPatch({}, [])).toThrow();
  });
});

describe('SCIM endpoint - Entra provisioning sequence', () => {
  let app: Awaited<ReturnType<typeof startApp>>;
  beforeAll(async () => {
    setupTestEnv();
    app = await startApp();
  });
  afterAll(async () => app?.close());

  it('requires the bearer token', async () => {
    const r = await fetch(`${app.base}/scim/v2/Users`);
    expect(r.status).toBe(401);
    expect((await r.json()).schemas[0]).toContain('Error');
  });

  it('replays the provisioning conversation', async () => {
    const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'src', 'scim', 'entra-sample-sequence.json'), 'utf8'));
    const vars: Record<string, string> = {};
    const sub = (s: string) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
    for (const step of fixture.steps) {
      const body = step.body ? sub(JSON.stringify(step.body)) : undefined;
      const r = await fetch(`${app.base}/scim/v2${sub(step.path)}`, {
        method: step.method,
        headers: { authorization: 'Bearer test-scim-token', 'content-type': 'application/scim+json' },
        body,
      });
      expect(r.status, step.name).toBe(step.expect);
      const json = r.status === 204 ? null : await r.json();
      if (step.capture) vars[step.capture] = json.id;
      if (step.expectTotal !== undefined) expect(json.totalResults, step.name).toBe(step.expectTotal);
      for (const [path, value] of Object.entries(step.assert ?? {})) {
        if (path.endsWith('.length')) expect((readPath(json, path.slice(0, -7)) as unknown[]).length, `${step.name}: ${path}`).toBe(value);
        else expect(readPath(json, path), `${step.name}: ${path}`).toEqual(typeof value === 'string' ? sub(value) : value);
      }
    }
  });
});

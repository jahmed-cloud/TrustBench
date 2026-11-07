// Stack health, one-click reset, SCIM replay and the Kerberos lab - no browser IdP needed.
import { expect, test } from '@playwright/test';
import { resetLab } from './helpers.ts';

test.beforeAll(async ({ request }) => {
  await resetLab(request);
});

test('stack is healthy and the UI loads', async ({ page, request }) => {
  expect((await request.get('/healthz')).ok()).toBeTruthy();
  const services = (await (await request.get('/api/services')).json()) as Array<{ name: string; ok: boolean }>;
  for (const name of ['lab-api', 'kdc', 'krb-app', 'krb-client']) expect(services.find((s) => s.name === name)?.ok, name).toBeTruthy();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'TrustBench', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Reset lab/ })).toBeVisible();
  const labs = (await (await request.get('/api/labs')).json()) as unknown[];
  expect(labs.length).toBeGreaterThan(10);
});

test('SCIM: replaying the Entra-shaped sequence creates, patches and deactivates a user', async ({ request }) => {
  const full = await (await request.post('/api/scim/demo', { data: { mode: 'full' } })).json();
  for (const r of full.results) expect(r.ok, `${r.name}: ${r.status} (expected ${r.expected})`).toBeTruthy();
  expect(full.results.map((r: any) => r.name).join('|')).toMatch(/Soft delete/);

  const keep = await (await request.post('/api/scim/demo', { data: { mode: 'keep' } })).json();
  expect(keep.results.every((r: any) => r.ok)).toBeTruthy();
  const res = await (await request.get('/api/scim/resources')).json();
  expect(res.users.length).toBeGreaterThan(0);
  expect(res.groups.length).toBeGreaterThan(0);

  // The SCIM endpoint itself requires the bearer token.
  expect((await request.get('/scim/v2/Users')).status()).toBe(401);
});

test('Kerberos: kinit + SPNEGO as alice works, RBAC denies bob, wrong SPN fails', async ({ request }) => {
  const run = async (body: Record<string, unknown>) => (await request.post('/api/kerberos/run', { data: body })).json();
  const info = await (await request.get('/api/kerberos/info')).json();
  const alice = info.users.find((u: any) => u.principal.startsWith('alice@'));
  const bob = info.users.find((u: any) => u.principal.startsWith('bob@'));

  await run({ action: 'kdestroy' });
  const k = await run({ action: 'kinit', principal: alice.principal, password: alice.password });
  expect(k.exitCode, k.stderr).toBe(0);

  const who = await run({ action: 'curl', host: 'krb-app.lab.local', path: '/whoami' });
  expect(who.stderr).toMatch(/HTTP\/1\.1 200/);
  expect(who.stdout).toContain('alice@LAB.LOCAL');
  const admin = await run({ action: 'curl', host: 'krb-app.lab.local', path: '/admin' });
  expect(admin.stderr).toMatch(/HTTP\/1\.1 200/);

  const alias = await run({ action: 'curl', host: 'krb-app-alias.lab.local', path: '/whoami' });
  expect(alias.stderr).not.toMatch(/HTTP\/1\.1 200/);
  expect(alias.explanations.length + (alias.stderr.match(/not found/i) ? 1 : 0)).toBeGreaterThan(0);

  await run({ action: 'kdestroy' });
  expect((await run({ action: 'kinit', principal: bob.principal, password: bob.password })).exitCode).toBe(0);
  const denied = await run({ action: 'curl', host: 'krb-app.lab.local', path: '/admin' });
  expect(denied.stderr).toMatch(/HTTP\/1\.1 403/);

  const skew = await run({ action: 'kinit', principal: alice.principal, password: alice.password, skewMinutes: 15 });
  expect(skew.exitCode).not.toBe(0);
  expect(`${skew.stderr}${skew.stdout}`).toMatch(/skew/i);
});

test('Kerberos: stale keytab drill and fix', async ({ request }) => {
  const run = async (body: Record<string, unknown>) => (await request.post('/api/kerberos/run', { data: body })).json();
  const info = await (await request.get('/api/kerberos/info')).json();
  const alice = info.users.find((u: any) => u.principal.startsWith('alice@'));
  expect((await request.post('/api/kerberos/rotate-service-key', { data: {} })).ok()).toBeTruthy();
  await run({ action: 'kdestroy' });
  await run({ action: 'kinit', principal: alice.principal, password: alice.password });
  const broken = await run({ action: 'curl', host: 'krb-app.lab.local', path: '/whoami' });
  expect(broken.stderr).not.toMatch(/HTTP\/1\.1 200/);
  expect((await request.post('/api/kerberos/export-keytab', { data: {} })).ok()).toBeTruthy();
  await run({ action: 'kdestroy' });
  await run({ action: 'kinit', principal: alice.principal, password: alice.password });
  const fixed = await run({ action: 'curl', host: 'krb-app.lab.local', path: '/whoami' });
  expect(fixed.stderr).toMatch(/HTTP\/1\.1 200/);
});

test('one-click reset clears trace, SCIM data and re-seeds Kerberos', async ({ request }) => {
  const r = await resetLab(request);
  expect(r.kerberos).toMatch(/re-created/);
  const res = await (await request.get('/api/scim/resources')).json();
  expect(res.users).toHaveLength(0);
  const trace = (await (await request.get('/api/trace')).json()) as Array<{ step: string; protocol: string }>;
  // Only the reset itself and the Kerberos realm re-seed it triggers may be in the trace now.
  expect(trace.some((e) => e.step === 'admin.reset')).toBeTruthy();
  expect(trace.filter((e) => e.step !== 'admin.reset' && e.protocol !== 'kerberos')).toEqual([]);
  const p = await (await request.get('/api/kerberos/principals')).json();
  expect(p.principals.find((x: any) => x.name.startsWith('HTTP/krb-app.lab.local')).kvno).toBeGreaterThan(0);
});

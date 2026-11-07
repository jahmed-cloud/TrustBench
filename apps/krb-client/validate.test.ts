import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAction, normalizePrincipal, validateSpn } from './validate.ts';

test('normalizes principals into the lab realm', () => {
  assert.equal(normalizePrincipal('alice'), 'alice@LAB.LOCAL');
  assert.equal(normalizePrincipal('alice@LAB.LOCAL'), 'alice@LAB.LOCAL');
  assert.throws(() => normalizePrincipal('alice@EVIL.COM'));
  assert.throws(() => normalizePrincipal('alice; rm -rf /'));
  assert.throws(() => normalizePrincipal('-alice'));
});

test('validates SPNs', () => {
  assert.equal(validateSpn('HTTP/krb-app.lab.local'), 'HTTP/krb-app.lab.local');
  assert.equal(validateSpn('HTTP/krb-app.lab.local@LAB.LOCAL'), 'HTTP/krb-app.lab.local');
  assert.throws(() => validateSpn('HTTP/$(id)'));
  assert.throws(() => validateSpn('krbtgt'));
});

test('restricts curl to lab hosts and paths', () => {
  assert.deepEqual(validateAction({ action: 'curl', host: 'krb-app.lab.local', path: '/admin' }).action, 'curl');
  assert.throws(() => validateAction({ action: 'curl', host: 'example.com', path: '/' }));
  assert.throws(() => validateAction({ action: 'curl', host: 'krb-app.lab.local', path: '/../etc/passwd' }));
});

test('validates kinit input and skew', () => {
  const a = validateAction({ action: 'kinit', principal: 'bob', password: 'x-Y_z!', skewMinutes: 15 });
  assert.equal(a.action, 'kinit');
  assert.throws(() => validateAction({ action: 'kinit', principal: 'bob', password: 'has space' }));
  assert.throws(() => validateAction({ action: 'kinit', principal: 'bob', password: 'p', skewMinutes: 999 }));
  assert.throws(() => validateAction({ action: 'rm' }));
});

// Argument validation for the allow-listed Kerberos workstation actions.
// Every value that reaches execFile goes through these checks first (no shell is ever used).

export const REALM = process.env.KRB_REALM ?? 'LAB.LOCAL';
export const ALLOWED_HOSTS = ['krb-app.lab.local', 'krb-app-alias.lab.local'] as const;
export const ALLOWED_PATHS = ['/', '/whoami', '/viewer', '/editor', '/admin'] as const;

const USER_RE = /^[A-Za-z0-9][A-Za-z0-9._\-]{0,63}$/;
const SPN_RE = /^[A-Za-z]{1,16}\/[A-Za-z0-9][A-Za-z0-9.\-]{0,127}$/;
const PASSWORD_RE = /^[\x21-\x7e]{1,128}$/; // printable ASCII, no spaces (password goes to stdin, never argv)

export type Action =
  | { action: 'kinit'; principal: string; password: string; skewMinutes?: number; trace?: boolean }
  | { action: 'klist' }
  | { action: 'kdestroy' }
  | { action: 'kvno'; spn: string; trace?: boolean }
  | { action: 'curl'; host: string; path: string; negotiate?: boolean; skewMinutes?: number; trace?: boolean };

export function normalizePrincipal(input: unknown): string {
  const v = String(input ?? '').trim();
  const [user, realm] = v.split('@');
  if (!USER_RE.test(user ?? '')) throw new Error(`Invalid user principal "${v}"`);
  if (realm !== undefined && realm !== REALM) throw new Error(`Only the ${REALM} realm exists in this lab`);
  return `${user}@${REALM}`;
}

export function validateSpn(input: unknown): string {
  const v = String(input ?? '').trim().replace(new RegExp(`@${REALM.replace(/\./g, '\\.')}$`), '');
  if (!SPN_RE.test(v)) throw new Error(`Invalid SPN "${input}" (expected service/host, e.g. HTTP/krb-app.lab.local)`);
  return v;
}

export function validateSkew(input: unknown): number {
  if (input === undefined || input === null || input === '') return 0;
  const n = Number(input);
  if (!Number.isInteger(n) || n < -120 || n > 120) throw new Error('skewMinutes must be an integer between -120 and 120');
  return n;
}

export function validateAction(body: any): Action {
  switch (body?.action) {
    case 'kinit': {
      const password = String(body.password ?? '');
      if (!PASSWORD_RE.test(password)) throw new Error('Password must be 1-128 printable characters without spaces');
      return { action: 'kinit', principal: normalizePrincipal(body.principal), password, skewMinutes: validateSkew(body.skewMinutes), trace: body.trace !== false };
    }
    case 'klist':
      return { action: 'klist' };
    case 'kdestroy':
      return { action: 'kdestroy' };
    case 'kvno':
      return { action: 'kvno', spn: validateSpn(body.spn), trace: body.trace !== false };
    case 'curl': {
      const host = String(body.host ?? '');
      const path = String(body.path ?? '/whoami');
      if (!(ALLOWED_HOSTS as readonly string[]).includes(host)) throw new Error(`Host must be one of ${ALLOWED_HOSTS.join(', ')}`);
      if (!(ALLOWED_PATHS as readonly string[]).includes(path)) throw new Error(`Path must be one of ${ALLOWED_PATHS.join(', ')}`);
      return { action: 'curl', host, path, negotiate: body.negotiate !== false, skewMinutes: validateSkew(body.skewMinutes), trace: body.trace === true };
    }
    default:
      throw new Error('Unknown action');
  }
}

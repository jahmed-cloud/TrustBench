// KDC agent: runs the MIT krb5kdc process and exposes a small, internal-only admin API
// (principals, keytab export, key rotation, one-click realm reset, live KDC log).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, rmSync, readdirSync, chmodSync, mkdirSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const PORT = 7001;
const REALM = process.env.KRB_REALM ?? 'LAB.LOCAL';
const TOKEN = process.env.INTERNAL_TOKEN ?? '';
const SERVER = process.env.SERVER_INTERNAL_URL ?? 'http://server:3000';
const DB_DIR = '/var/lib/krb5kdc';
const KEYTAB = '/keytabs/http.keytab';
const SERVICE_PRINCIPAL = 'HTTP/krb-app.lab.local';

const SEED_USERS: Array<{ name: string; password: string }> = [
  { name: 'alice', password: process.env.KRB_ALICE_PASSWORD ?? 'Alice-Lab-Pass1' },
  { name: 'bob', password: process.env.KRB_BOB_PASSWORD ?? 'Bob-Lab-Pass1' },
  { name: 'carol', password: process.env.KRB_CAROL_PASSWORD ?? 'Carol-Lab-Pass1' },
];

const PRINCIPAL_RE = /^[A-Za-z0-9][A-Za-z0-9._\-]{0,63}(\/[A-Za-z0-9][A-Za-z0-9._\-]{0,127})?$/;
const PASSWORD_RE = /^[A-Za-z0-9!#%^*()_+=\-.,:~]{8,64}$/;

type LogLine = { seq: number; ts: string; line: string };
const log: LogLine[] = [];
let seq = 0;
let kdc: ChildProcess | null = null;
let stopping = false;

function pushLog(line: string) {
  const entry = { seq: ++seq, ts: new Date().toISOString(), line };
  log.push(entry);
  if (log.length > 500) log.shift();
  void forwardTrace(line);
}

async function forwardTrace(line: string) {
  const m = line.match(/\b(AS_REQ|TGS_REQ)\b.*?:\s*(\w+):\s*(.*)$/);
  const level = /ISSUE/.test(line) ? 'success' : /PREAUTH_FAILED|UNKNOWN|SKEW|ERR|failed/i.test(line) ? 'error' : /NEEDED_PREAUTH/.test(line) ? 'info' : 'info';
  try {
    await fetch(`${SERVER}/internal/trace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': TOKEN },
      body: JSON.stringify({
        protocol: 'kerberos',
        connection: 'kdc',
        step: m ? `kdc.${m[1].toLowerCase()}` : 'kdc.log',
        direction: 'internal',
        level,
        summary: m ? `${m[1]} → ${m[2]}: ${m[3]}`.slice(0, 300) : line.slice(0, 300),
        payload: { line },
      }),
    });
  } catch {
    /* server not up yet */
  }
}

async function kadmin(query: string) {
  const { stdout, stderr } = await run('kadmin.local', ['-r', REALM, '-q', query], { timeout: 20000 });
  return (stdout + stderr).trim();
}

function dbExists() {
  return existsSync(`${DB_DIR}/principal`);
}

async function exportKeytab(principal = SERVICE_PRINCIPAL) {
  mkdirSync('/keytabs', { recursive: true });
  if (existsSync(KEYTAB)) rmSync(KEYTAB);
  const out = await kadmin(`ktadd -norandkey -k ${KEYTAB} ${principal}`);
  // Lab only: world-readable so the krb-app container can read it. In production a keytab
  // must be readable only by the service account.
  chmodSync(KEYTAB, 0o644);
  return out;
}

async function seed() {
  pushLog(`[agent] creating realm ${REALM} database`);
  await run('kdb5_util', ['create', '-s', '-r', REALM, '-P', process.env.KRB_MASTER_PASSWORD ?? 'lab-master-key'], { timeout: 60000 });
  for (const u of SEED_USERS) {
    await kadmin(`addprinc -pw ${u.password} ${u.name}`);
    pushLog(`[agent] created user principal ${u.name}@${REALM}`);
  }
  await kadmin(`addprinc -randkey ${SERVICE_PRINCIPAL}`);
  pushLog(`[agent] created service principal ${SERVICE_PRINCIPAL}@${REALM}`);
  await exportKeytab();
  pushLog(`[agent] exported keytab ${KEYTAB}`);
}

function startKdc() {
  stopping = false;
  kdc = spawn('krb5kdc', ['-n', '-r', REALM], { stdio: ['ignore', 'pipe', 'pipe'] });
  const onData = (buf: Buffer) => buf.toString().split('\n').filter(Boolean).forEach(pushLog);
  kdc.stdout?.on('data', onData);
  kdc.stderr?.on('data', onData);
  kdc.on('exit', (code) => {
    pushLog(`[agent] krb5kdc exited (${code})`);
    kdc = null;
    if (!stopping) setTimeout(startKdc, 2000);
  });
  pushLog('[agent] krb5kdc started');
}

async function stopKdc() {
  if (!kdc) return;
  stopping = true;
  const p = kdc;
  await new Promise<void>((resolve) => {
    p.once('exit', () => resolve());
    p.kill('SIGTERM');
    setTimeout(resolve, 3000);
  });
}

async function resetRealm() {
  await stopKdc();
  for (const f of existsSync(DB_DIR) ? readdirSync(DB_DIR) : []) {
    if (f.startsWith('principal') || f === 'stash') rmSync(`${DB_DIR}/${f}`, { force: true });
  }
  await seed();
  startKdc();
}

async function listPrincipals() {
  const out = await kadmin('listprincs');
  const names = out.split('\n').map((l) => l.trim()).filter((l) => l.includes('@') && !l.startsWith('Authenticating'));
  const result = [];
  for (const name of names) {
    const info = await kadmin(`getprinc ${name}`);
    const kvno = info.match(/vno (\d+)/)?.[1];
    const attrs = info.match(/Attributes:\s*(.*)/)?.[1]?.trim() ?? '';
    const builtin = /^(K\/M|kadmin\/|krbtgt\/|kiprop\/)/.test(name);
    result.push({ name, kvno: kvno ? Number(kvno) : null, attributes: attrs, builtin });
  }
  return result;
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return {};
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function principalArg(value: unknown): string {
  const v = String(value ?? '');
  const bare = v.replace(new RegExp(`@${REALM.replace(/\./g, '\\.')}$`), '');
  if (!PRINCIPAL_RE.test(bare)) throw new Error(`Invalid principal name "${v}"`);
  return bare;
}

const server = createServer(async (req, res) => {
  if (req.headers['x-internal-token'] !== TOKEN) return send(res, 401, { error: 'unauthorized' });
  const url = new URL(req.url ?? '/', 'http://kdc');
  try {
    if (req.method === 'GET' && url.pathname === '/status') {
      return send(res, 200, { realm: REALM, running: !!kdc, database: dbExists(), keytab: existsSync(KEYTAB) });
    }
    if (req.method === 'GET' && url.pathname === '/log') {
      const since = Number(url.searchParams.get('since') ?? 0);
      return send(res, 200, { lines: log.filter((l) => l.seq > since) });
    }
    if (req.method === 'GET' && url.pathname === '/principals') {
      return send(res, 200, { principals: await listPrincipals() });
    }
    if (req.method === 'GET' && url.pathname === '/keytab') {
      const { stdout } = await run('klist', ['-k', '-t', '-e', KEYTAB]).catch((e) => ({ stdout: String(e.stderr ?? e.message) }));
      return send(res, 200, { command: `klist -k -t -e ${KEYTAB}`, output: stdout });
    }
    const body = req.method === 'POST' || req.method === 'DELETE' ? await readBody(req) : {};
    if (req.method === 'POST' && url.pathname === '/principals') {
      const name = principalArg(body.name);
      if (body.password !== undefined && !PASSWORD_RE.test(String(body.password))) {
        throw new Error('Password must be 8-64 characters of letters, digits or !#%^*()_+=-.,:~');
      }
      const q = body.password ? `addprinc -pw ${body.password} ${name}` : `addprinc -randkey ${name}`;
      const out = await kadmin(q);
      pushLog(`[agent] ${body.password ? 'addprinc -pw ****' : 'addprinc -randkey'} ${name}`);
      return send(res, 200, { command: `kadmin.local -q "${body.password ? q.replace(String(body.password), '****') : q}"`, output: out });
    }
    if (req.method === 'DELETE' && url.pathname === '/principals') {
      const name = principalArg(body.name ?? url.searchParams.get('name'));
      const out = await kadmin(`delprinc -force ${name}`);
      pushLog(`[agent] delprinc ${name}`);
      return send(res, 200, { command: `kadmin.local -q "delprinc -force ${name}"`, output: out });
    }
    if (req.method === 'POST' && url.pathname === '/principals/lock') {
      // Leaver / rehire: -allow_tix makes the KDC refuse every ticket for the principal (KDC_ERR_POLICY).
      const name = principalArg(body.name);
      const flag = body.locked === false ? '+allow_tix' : '-allow_tix';
      const out = await kadmin(`modprinc ${flag} ${name}`);
      pushLog(`[agent] modprinc ${flag} ${name}`);
      return send(res, 200, { command: `kadmin.local -q "modprinc ${flag} ${name}"`, output: out });
    }
    if (req.method === 'POST' && url.pathname === '/rotate-service-key') {
      const name = principalArg(body.principal ?? SERVICE_PRINCIPAL);
      const out = await kadmin(`cpw -randkey ${name}`);
      pushLog(`[agent] rotated key for ${name} (keytab NOT updated)`);
      return send(res, 200, { command: `kadmin.local -q "cpw -randkey ${name}"`, output: out });
    }
    if (req.method === 'POST' && url.pathname === '/export-keytab') {
      const name = principalArg(body.principal ?? SERVICE_PRINCIPAL);
      const out = await exportKeytab(name);
      pushLog(`[agent] re-exported keytab for ${name}`);
      return send(res, 200, { command: `kadmin.local -q "ktadd -norandkey -k ${KEYTAB} ${name}"`, output: out });
    }
    if (req.method === 'POST' && url.pathname === '/reset') {
      await resetRealm();
      return send(res, 200, { ok: true, message: `Realm ${REALM} re-created from seed` });
    }
    return send(res, 404, { error: 'not found' });
  } catch (err: any) {
    return send(res, 400, { error: String(err?.stderr || err?.message || err) });
  }
});

(async () => {
  if (!dbExists()) await seed();
  else if (!existsSync(KEYTAB)) await exportKeytab();
  startKdc();
  server.listen(PORT, () => pushLog(`[agent] admin API listening on :${PORT}`));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

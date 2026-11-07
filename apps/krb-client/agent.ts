// "Workstation" agent for the Kerberos lab. It runs a fixed set of Kerberos client commands
// (kinit, klist, kvno, curl --negotiate, kdestroy) on behalf of the lab UI and returns their output.
import { createServer, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { validateAction, type Action } from './validate.ts';

const PORT = 7000;
const TOKEN = process.env.INTERNAL_TOKEN ?? '';
const SERVER = process.env.SERVER_INTERNAL_URL ?? 'http://server:3000';

type Result = { command: string; exitCode: number; stdout: string; stderr: string; durationMs: number };

function exec(cmd: string, args: string[], opts: { input?: string; env?: Record<string, string> } = {}): Promise<Omit<Result, 'command'>> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...opts.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.on('error', (e) => (stderr += String(e)));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr, durationMs: Date.now() - started });
    });
    if (opts.input !== undefined) child.stdin.write(opts.input);
    child.stdin.end();
  });
}

function withSkew(skew: number | undefined, cmd: string, args: string[]): [string, string[], string] {
  if (!skew) return [cmd, args, ''];
  const spec = `${skew > 0 ? '+' : ''}${skew}m`;
  return ['faketime', ['-f', spec, cmd, ...args], `faketime -f '${spec}' `];
}

async function runAction(a: Action): Promise<Result> {
  const traceEnv = 'trace' in a && a.trace ? { KRB5_TRACE: '/dev/stderr' } : undefined;
  const tracePrefix = traceEnv ? 'KRB5_TRACE=/dev/stderr ' : '';
  switch (a.action) {
    case 'kinit': {
      const [cmd, args, prefix] = withSkew(a.skewMinutes, 'kinit', [a.principal]);
      const r = await exec(cmd, args, { input: `${a.password}\n`, env: traceEnv });
      return { command: `echo '********' | ${tracePrefix}${prefix}kinit ${a.principal}`, ...r };
    }
    case 'klist':
      return { command: 'klist -e -f', ...(await exec('klist', ['-e', '-f'])) };
    case 'kdestroy':
      return { command: 'kdestroy', ...(await exec('kdestroy', [])) };
    case 'kvno':
      return { command: `${tracePrefix}kvno ${a.spn}`, ...(await exec('kvno', [a.spn], { env: traceEnv })) };
    case 'curl': {
      const url = `http://${a.host}:8088${a.path}`;
      const curlArgs = ['-sS', '-v', ...(a.negotiate ? ['--negotiate', '-u', ':'] : []), url];
      const [cmd, args, prefix] = withSkew(a.skewMinutes, 'curl', curlArgs);
      const r = await exec(cmd, args, { env: traceEnv });
      return { command: `${tracePrefix}${prefix}curl ${curlArgs.join(' ')}`, ...r };
    }
  }
}

async function report(a: Action, r: Result) {
  const ok = r.exitCode === 0 && !(a.action === 'curl' && /HTTP\/1\.1 (401|403|5\d\d)/.test(r.stderr));
  try {
    await fetch(`${SERVER}/internal/trace`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': TOKEN },
      body: JSON.stringify({
        protocol: 'kerberos',
        connection: 'workstation',
        step: `client.${a.action}`,
        direction: 'out',
        level: ok ? 'success' : 'error',
        summary: `${r.command} → exit ${r.exitCode}`,
        payload: { ...r, stderr: r.stderr.slice(0, 20000), stdout: r.stdout.slice(0, 20000) },
      }),
    });
  } catch {
    /* ignore */
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  if (req.headers['x-internal-token'] !== TOKEN) return send(res, 401, { error: 'unauthorized' });
  if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { error: 'not found' });
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  let action: Action;
  try {
    action = validateAction(JSON.parse(Buffer.concat(chunks).toString() || '{}'));
  } catch (e: any) {
    return send(res, 400, { error: e.message });
  }
  const result = await runAction(action);
  void report(action, result);
  send(res, 200, result);
}).listen(PORT, () => console.log(`krb-client agent on :${PORT}`));

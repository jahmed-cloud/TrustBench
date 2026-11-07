import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { reloadConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';

export function setupTestEnv() {
  process.env.DB_FILE = ':memory:';
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'trustbench-test-'));
  // Keep entra.json (written by the Entra setup tests) out of the repository.
  process.env.BOOTSTRAP_DIR = join(process.env.DATA_DIR, 'bootstrap');
  process.env.PUBLIC_BASE_URL = 'http://localhost:3999';
  process.env.PUBLIC_DIR = join(process.env.DATA_DIR, 'no-ui');
  process.env.LABS_DIR = join(import.meta.dirname, '..', '..', '..', 'labs');
  process.env.SCIM_TOKEN = 'test-scim-token';
  reloadConfig();
  openDb();
}

export async function startApp() {
  const { createApp } = await import('../src/app.ts');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

/** Reads "a.b[0].c" style paths, including URN keys that contain dots and colons. */
export function readPath(obj: any, path: string): unknown {
  const urn = path.match(/^(urn:[^.]+:\d\.\d:[A-Za-z]+)\.(.*)$/);
  if (urn) return readPath(obj?.[urn[1]!], urn[2]!);
  return path.split('.').reduce((acc: any, part) => {
    if (acc === undefined || acc === null) return undefined;
    const m = part.match(/^(\w+)\[(\d+)\]$/);
    if (m) return acc[m[1]!]?.[Number(m[2])];
    return acc[part];
  }, obj);
}

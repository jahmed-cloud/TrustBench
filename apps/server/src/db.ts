import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cfg } from './config.ts';

let db: DatabaseSync | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS connections (
  slug TEXT PRIMARY KEY, provider TEXT NOT NULL, protocol TEXT NOT NULL, name TEXT NOT NULL,
  config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS trace_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, correlation_id TEXT, connection TEXT,
  protocol TEXT NOT NULL, step TEXT NOT NULL, direction TEXT, level TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT);
CREATE INDEX IF NOT EXISTS trace_protocol ON trace_events(protocol, id);
CREATE TABLE IF NOT EXISTS scim_resources (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, user_name TEXT, external_id TEXT, display_name TEXT,
  data TEXT NOT NULL, created TEXT NOT NULL, modified TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS scim_unique_user ON scim_resources(type, user_name COLLATE NOCASE) WHERE user_name IS NOT NULL;
CREATE TABLE IF NOT EXISTS lab_progress (
  lab_id TEXT NOT NULL, check_id TEXT NOT NULL, status TEXT NOT NULL, completed_at TEXT, PRIMARY KEY (lab_id, check_id));
CREATE TABLE IF NOT EXISTS certs (
  id TEXT PRIMARY KEY, purpose TEXT NOT NULL, cert_pem TEXT NOT NULL, key_pem TEXT NOT NULL,
  thumbprint TEXT NOT NULL, not_after TEXT NOT NULL, created_at TEXT NOT NULL);
`;

export function openDb(file?: string) {
  const c = cfg();
  const path = file ?? (c.dbFile || join(c.dataDir, 'trustbench.db'));
  if (path !== ':memory:') mkdirSync(c.dataDir, { recursive: true });
  db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

export function getDb(): DatabaseSync {
  if (!db) throw new Error('Database not opened');
  return db;
}

export function closeDb() {
  db?.close();
  db = null;
}

export const nowIso = () => new Date().toISOString();

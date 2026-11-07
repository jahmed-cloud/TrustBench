import { getDb } from './db.ts';

export function getSetting<T>(key: string, fallback: T): T {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    // A stored null means "cleared" (setSetting(key, null)), so callers get their fallback, not null.
    return (JSON.parse(row.value) ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: unknown) {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

export function deleteSettings(prefix: string) {
  getDb().prepare('DELETE FROM settings WHERE key LIKE ?').run(`${prefix}%`);
}

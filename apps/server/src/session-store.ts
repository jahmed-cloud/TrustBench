import session from 'express-session';
import { getDb } from './db.ts';

/** express-session store backed by the lab SQLite database (so "Reset" can sign everyone out). */
export class SqliteSessionStore extends session.Store {
  get(sid: string, cb: (err: any, s?: session.SessionData | null) => void) {
    try {
      const row = getDb().prepare('SELECT data, expires FROM sessions WHERE sid = ?').get(sid) as { data: string; expires: number } | undefined;
      if (!row || row.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.data));
    } catch (e) {
      cb(e);
    }
  }

  set(sid: string, s: session.SessionData, cb?: (err?: any) => void) {
    try {
      const maxAge = s.cookie?.maxAge ?? 8 * 3600_000;
      getDb()
        .prepare('INSERT INTO sessions (sid, data, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires')
        .run(sid, JSON.stringify(s), Date.now() + maxAge);
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }

  touch(sid: string, s: session.SessionData, cb?: (err?: any) => void) {
    try {
      const maxAge = s.cookie?.maxAge ?? 8 * 3600_000;
      getDb().prepare('UPDATE sessions SET expires = ? WHERE sid = ?').run(Date.now() + maxAge, sid);
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }

  destroy(sid: string, cb?: (err?: any) => void) {
    try {
      getDb().prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }

  clear(cb?: (err?: any) => void) {
    try {
      getDb().exec('DELETE FROM sessions');
      cb?.();
    } catch (e) {
      cb?.(e);
    }
  }

  length(cb: (err: any, length?: number) => void) {
    try {
      const row = getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires > ?').get(Date.now()) as { n: number };
      cb(null, row.n);
    } catch (e) {
      cb(e);
    }
  }
}

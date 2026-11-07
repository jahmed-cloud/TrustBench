import { randomUUID } from 'node:crypto';
import { getDb, nowIso } from '../db.ts';
import { ScimError } from './filter.ts';

export type ResourceType = 'User' | 'Group';
export type StoredResource = { id: string; type: ResourceType; data: Record<string, any>; created: string; modified: string; version: number };

function fromRow(r: any): StoredResource {
  return { id: r.id, type: r.type, data: JSON.parse(r.data), created: r.created, modified: r.modified, version: r.version };
}

const userNameOf = (type: ResourceType, data: Record<string, any>) => (type === 'User' ? (data.userName ?? null) : (data.displayName ?? null));

function write(type: ResourceType, id: string, data: Record<string, any>, created: string, version: number) {
  try {
    getDb()
      .prepare(
        `INSERT INTO scim_resources (id, type, user_name, external_id, display_name, data, created, modified, version) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET user_name = excluded.user_name, external_id = excluded.external_id, display_name = excluded.display_name,
           data = excluded.data, modified = excluded.modified, version = excluded.version`,
      )
      .run(id, type, userNameOf(type, data), data.externalId ?? null, data.displayName ?? null, JSON.stringify(data), created, nowIso(), version);
  } catch (e: any) {
    if (String(e.message).includes('UNIQUE')) throw new ScimError(409, `${type === 'User' ? 'userName' : 'displayName'} "${userNameOf(type, data)}" already exists`, 'uniqueness');
    throw e;
  }
}

export function createResource(type: ResourceType, data: Record<string, any>): StoredResource {
  const id = randomUUID();
  const clean: Record<string, any> = { ...data, id };
  delete clean.meta;
  write(type, id, clean, nowIso(), 1);
  return getResource(type, id)!;
}

export function getResource(type: ResourceType, id: string): StoredResource | undefined {
  const r = getDb().prepare('SELECT * FROM scim_resources WHERE type = ? AND id = ?').get(type, id);
  return r ? fromRow(r) : undefined;
}

export function listResources(type: ResourceType): StoredResource[] {
  return (getDb().prepare('SELECT * FROM scim_resources WHERE type = ? ORDER BY created').all(type) as any[]).map(fromRow);
}

export function saveResource(existing: StoredResource, data: Record<string, any>): StoredResource {
  const clean: Record<string, any> = { ...data, id: existing.id };
  delete clean.meta;
  write(existing.type, existing.id, clean, existing.created, existing.version + 1);
  return getResource(existing.type, existing.id)!;
}

export function deleteResource(type: ResourceType, id: string) {
  const res = getDb().prepare('DELETE FROM scim_resources WHERE type = ? AND id = ?').run(type, id);
  if (type === 'User') {
    for (const g of listResources('Group')) {
      const members = (g.data.members ?? []) as any[];
      if (members.some((m) => m.value === id)) saveResource(g, { ...g.data, members: members.filter((m) => m.value !== id) });
    }
  }
  return Number(res.changes) > 0;
}

export function clearScim() {
  getDb().exec('DELETE FROM scim_resources');
}

export function groupsOfUser(userId: string) {
  return listResources('Group').filter((g) => ((g.data.members ?? []) as any[]).some((m) => m.value === userId));
}

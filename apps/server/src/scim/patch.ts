// SCIM PATCH (RFC 7644 §3.5.2) with the quirks of the Microsoft Entra provisioning service:
// "Add"/"Replace"/"Remove" in any case, boolean values as "True"/"False" strings, value objects
// without a path whose keys are themselves paths, enterprise "manager" sent as a bare ID.
import { getKey, matches, parseFilter, ScimError, splitPath } from './filter.ts';

export type PatchOp = { op: string; path?: string; value?: unknown };

const BOOLEAN_ATTRS = new Set(['active', 'primary']);

function coerce(attrName: string | undefined, value: unknown): unknown {
  if (typeof value === 'string' && attrName && BOOLEAN_ATTRS.has(attrName.toLowerCase())) {
    if (value.toLowerCase() === 'true') return true;
    if (value.toLowerCase() === 'false') return false;
  }
  if (attrName?.toLowerCase() === 'manager' && typeof value === 'string') return { value };
  return value;
}

type ParsedPath = { segments: string[]; filter?: string; sub?: string[] };

function parsePath(path: string): ParsedPath {
  const m = path.match(/^([^[]+)\[(.+)\](?:\.(.+))?$/);
  if (m) return { segments: splitPath(m[1]!), filter: m[2], sub: m[3] ? m[3].split('.') : undefined };
  return { segments: splitPath(path) };
}

/** Walks/creates the parent object for a path and returns [parent, finalKey]. */
function parentFor(root: any, segments: string[], create: boolean): [any, string] | null {
  let obj = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    const k = getKey(obj, seg) ?? (create ? seg : undefined);
    if (k === undefined) return null;
    if (obj[k] === undefined || obj[k] === null || typeof obj[k] !== 'object') {
      if (!create) return null;
      obj[k] = {};
    }
    obj = obj[k];
  }
  const last = segments[segments.length - 1]!;
  return [obj, getKey(obj, last) ?? last];
}

function setValue(root: any, path: string, value: unknown, mode: 'add' | 'replace', changes: string[]) {
  const p = parsePath(path);
  if (p.filter) {
    const target = parentFor(root, p.segments, true)!;
    const [parent, key] = target;
    if (!Array.isArray(parent[key])) parent[key] = [];
    const filter = parseFilter(p.filter);
    let items = (parent[key] as any[]).filter((item) => matches(item, filter));
    if (!items.length) {
      // Create the element implied by the filter, e.g. emails[type eq "work"] -> { type: "work" }.
      const seed: Record<string, unknown> = {};
      const eq = p.filter.match(/^\s*(\w+)\s+eq\s+"([^"]*)"\s*$/i);
      if (eq) seed[eq[1]!] = eq[2];
      parent[key].push(seed);
      items = [seed];
    }
    for (const item of items) {
      if (p.sub) {
        const [sp, sk] = parentFor(item, p.sub, true)!;
        sp[sk] = coerce(sk, value);
      } else if (value && typeof value === 'object') Object.assign(item, value);
    }
    changes.push(`${mode} ${path}`);
    return;
  }
  const [parent, key] = parentFor(root, p.segments, true)!;
  const v = coerce(key, value);
  if (mode === 'add' && Array.isArray(v)) {
    const existing: any[] = Array.isArray(parent[key]) ? parent[key] : [];
    for (const item of v) {
      const dup = existing.some((e) => (e && typeof e === 'object' && item && typeof item === 'object' ? (e as any).value !== undefined && (e as any).value === (item as any).value : e === item));
      if (!dup) existing.push(item);
    }
    parent[key] = existing;
  } else if (mode === 'add' && v && typeof v === 'object' && !Array.isArray(v) && parent[key] && typeof parent[key] === 'object' && !Array.isArray(parent[key])) {
    Object.assign(parent[key], v);
  } else {
    parent[key] = v;
  }
  changes.push(`${mode} ${path}`);
}

function removeValue(root: any, path: string, value: unknown, changes: string[]) {
  const p = parsePath(path);
  const target = parentFor(root, p.segments, false);
  if (!target) return;
  const [parent, key] = target;
  if (!(key in parent)) return;
  if (p.filter) {
    const filter = parseFilter(p.filter);
    if (!Array.isArray(parent[key])) return;
    if (p.sub) {
      for (const item of parent[key].filter((i: any) => matches(i, filter))) {
        const t = parentFor(item, p.sub, false);
        if (t) delete t[0][t[1]];
      }
    } else parent[key] = parent[key].filter((i: any) => !matches(i, filter));
    changes.push(`remove ${path}`);
    return;
  }
  if (Array.isArray(parent[key]) && Array.isArray(value)) {
    const remove = new Set(value.map((v: any) => (v && typeof v === 'object' ? v.value : v)));
    parent[key] = parent[key].filter((i: any) => !remove.has(i && typeof i === 'object' ? i.value : i));
  } else delete parent[key];
  changes.push(`remove ${path}`);
}

export function applyPatch(resource: Record<string, any>, operations: PatchOp[]) {
  if (!Array.isArray(operations) || !operations.length) throw new ScimError(400, 'PatchOp must contain Operations', 'invalidSyntax');
  const changes: string[] = [];
  for (const raw of operations) {
    const op = String(raw.op ?? '').toLowerCase();
    if (op !== 'add' && op !== 'replace' && op !== 'remove') throw new ScimError(400, `Unsupported op "${raw.op}"`, 'invalidSyntax');
    if (op === 'remove') {
      if (!raw.path) throw new ScimError(400, 'remove requires a path', 'noTarget');
      removeValue(resource, raw.path, raw.value, changes);
    } else if (!raw.path) {
      if (!raw.value || typeof raw.value !== 'object') throw new ScimError(400, `${op} without path needs an object value`, 'invalidValue');
      for (const [k, v] of Object.entries(raw.value as Record<string, unknown>)) setValue(resource, k, v, op, changes);
    } else setValue(resource, raw.path, raw.value, op, changes);
  }
  return changes;
}

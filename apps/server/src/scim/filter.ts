// SCIM 2.0 filter parsing / evaluation (RFC 7644 §3.4.2.2) - enough for Entra and common clients:
// eq ne co sw ew pr gt ge lt le, and / or / not, parentheses, URN-qualified and dotted attribute paths.

export type Cmp = { kind: 'cmp'; attr: string; op: string; value?: unknown };
export type Expr = Cmp | { kind: 'and' | 'or'; left: Expr; right: Expr } | { kind: 'not'; expr: Expr };

export class ScimError extends Error {
  status: number;
  scimType?: string;
  constructor(status: number, detail: string, scimType?: string) {
    super(detail);
    this.status = status;
    this.scimType = scimType;
  }
}

function tokenize(s: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === '(' || ch === ')') {
      tokens.push(ch);
      i++;
    } else if (ch === '"') {
      let j = i + 1;
      let str = '';
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && j + 1 < s.length) j++;
        str += s[j];
        j++;
      }
      if (j >= s.length) throw new ScimError(400, 'Unterminated string in filter', 'invalidFilter');
      tokens.push(JSON.stringify(str));
      i = j + 1;
    } else {
      let j = i;
      while (j < s.length && !/[\s()]/.test(s[j]!)) j++;
      tokens.push(s.slice(i, j));
      i = j;
    }
  }
  return tokens;
}

const OPS = ['eq', 'ne', 'co', 'sw', 'ew', 'pr', 'gt', 'ge', 'lt', 'le'];

export function parseFilter(input: string): Expr {
  const t = tokenize(input);
  let pos = 0;
  const peek = () => t[pos];
  const next = () => t[pos++];

  function primary(): Expr {
    const tok = next();
    if (tok === undefined) throw new ScimError(400, 'Unexpected end of filter', 'invalidFilter');
    if (tok === '(') {
      const e = orExpr();
      if (next() !== ')') throw new ScimError(400, 'Missing ")" in filter', 'invalidFilter');
      return e;
    }
    if (tok.toLowerCase() === 'not') return { kind: 'not', expr: primary() };
    const op = next()?.toLowerCase();
    if (!op || !OPS.includes(op)) throw new ScimError(400, `Unsupported operator "${op}"`, 'invalidFilter');
    if (op === 'pr') return { kind: 'cmp', attr: tok, op };
    const raw = next();
    if (raw === undefined) throw new ScimError(400, 'Missing comparison value', 'invalidFilter');
    let value: unknown;
    if (raw.startsWith('"')) value = JSON.parse(raw);
    else if (raw === 'true' || raw === 'false') value = raw === 'true';
    else if (raw === 'null') value = null;
    else if (!Number.isNaN(Number(raw))) value = Number(raw);
    else throw new ScimError(400, `Invalid value ${raw}`, 'invalidFilter');
    return { kind: 'cmp', attr: tok, op, value };
  }
  function andExpr(): Expr {
    let left = primary();
    while (peek()?.toLowerCase() === 'and') {
      next();
      left = { kind: 'and', left, right: primary() };
    }
    return left;
  }
  function orExpr(): Expr {
    let left = andExpr();
    while (peek()?.toLowerCase() === 'or') {
      next();
      left = { kind: 'or', left, right: andExpr() };
    }
    return left;
  }
  const e = orExpr();
  if (pos < t.length) throw new ScimError(400, `Unexpected token "${t[pos]}" in filter`, 'invalidFilter');
  return e;
}

/** Case-insensitive property lookup (SCIM attribute names are case-insensitive). */
export function getKey(obj: any, key: string): string | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  const lower = key.toLowerCase();
  return Object.keys(obj).find((k) => k.toLowerCase() === lower);
}

/** Splits "urn:...:User:manager.value" into ["urn:...:User", "manager", "value"]; "name.givenName" into ["name", "givenName"]. */
export function splitPath(path: string): string[] {
  if (path.toLowerCase().startsWith('urn:')) {
    const idx = path.lastIndexOf(':');
    const schema = path.slice(0, idx);
    return [schema, ...path.slice(idx + 1).split('.')];
  }
  return path.split('.');
}

export function valuesAt(obj: any, path: string): unknown[] {
  let current: unknown[] = [obj];
  for (const part of splitPath(path)) {
    const nextVals: unknown[] = [];
    for (const c of current) {
      const items = Array.isArray(c) ? c : [c];
      for (const item of items) {
        const k = getKey(item, part);
        if (k !== undefined) {
          const v = (item as any)[k];
          if (Array.isArray(v)) nextVals.push(...v);
          else nextVals.push(v);
        }
      }
    }
    current = nextVals;
  }
  return current.flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v !== undefined);
}

function compare(actual: unknown, op: string, expected: unknown): boolean {
  if (typeof actual === 'string' && typeof expected === 'string') {
    const a = actual.toLowerCase();
    const b = expected.toLowerCase();
    switch (op) {
      case 'eq': return a === b;
      case 'ne': return a !== b;
      case 'co': return a.includes(b);
      case 'sw': return a.startsWith(b);
      case 'ew': return a.endsWith(b);
      case 'gt': return a > b;
      case 'ge': return a >= b;
      case 'lt': return a < b;
      case 'le': return a <= b;
    }
  }
  if (op === 'eq') return actual === expected || String(actual).toLowerCase() === String(expected).toLowerCase();
  if (op === 'ne') return actual !== expected;
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (op === 'gt') return actual > expected;
    if (op === 'ge') return actual >= expected;
    if (op === 'lt') return actual < expected;
    if (op === 'le') return actual <= expected;
  }
  return false;
}

export function matches(obj: any, e: Expr): boolean {
  switch (e.kind) {
    case 'and': return matches(obj, e.left) && matches(obj, e.right);
    case 'or': return matches(obj, e.left) || matches(obj, e.right);
    case 'not': return !matches(obj, e.expr);
    case 'cmp': {
      const vals = valuesAt(obj, e.attr);
      if (e.op === 'pr') return vals.some((v) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0));
      if (e.op === 'ne') return vals.length === 0 || vals.every((v) => compare(v, 'ne', e.value));
      return vals.some((v) => compare(v, e.op, e.value));
    }
  }
}

// Minimal DER walker that explains what is inside an HTTP "Authorization: Negotiate <token>" header:
// SPNEGO NegTokenInit -> mechTypes -> Kerberos AP-REQ -> ticket realm / SPN / enctype / kvno.
// (The encrypted parts cannot be read without the service key; that is the point of Kerberos.)

type Der = { cls: number; constructed: boolean; tagNum: number; value: Buffer; end: number };

function read(buf: Buffer, offset: number): Der {
  const tag = buf[offset];
  if (tag === undefined) throw new Error('truncated DER');
  const cls = tag >> 6;
  const constructed = (tag & 0x20) !== 0;
  let tagNum = tag & 0x1f;
  let p = offset + 1;
  if (tagNum === 0x1f) {
    tagNum = 0;
    let b: number;
    do {
      b = buf[p++]!;
      tagNum = (tagNum << 7) | (b & 0x7f);
    } while (b & 0x80);
  }
  let len = buf[p++]!;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p++]!;
  }
  if (p + len > buf.length) throw new Error('DER length exceeds buffer');
  return { cls, constructed, tagNum, value: buf.subarray(p, p + len), end: p + len };
}

function children(node: Der): Der[] {
  const out: Der[] = [];
  let p = 0;
  while (p < node.value.length) {
    const c = read(node.value, p);
    out.push(c);
    p = c.end;
  }
  return out;
}

const ctx = (nodes: Der[], n: number) => nodes.find((c) => c.cls === 2 && c.tagNum === n);

function oid(buf: Buffer): string {
  const first = buf[0]!;
  const parts = [Math.floor(first / 40), first % 40];
  let v = 0;
  for (let i = 1; i < buf.length; i++) {
    v = v * 128 + (buf[i]! & 0x7f);
    if (!(buf[i]! & 0x80)) {
      parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

function int(node: Der | undefined): number | undefined {
  if (!node) return undefined;
  const inner = read(node.value, 0);
  return inner.value.reduce((acc, b) => acc * 256 + b, 0);
}

function str(node: Der | undefined): string | undefined {
  if (!node) return undefined;
  return read(node.value, 0).value.toString('utf8');
}

export const OIDS: Record<string, string> = {
  '1.3.6.1.5.5.2': 'SPNEGO',
  '1.2.840.113554.1.2.2': 'Kerberos 5',
  '1.2.840.48018.1.2.2': 'Kerberos 5 (legacy Microsoft OID)',
  '1.3.6.1.4.1.311.2.2.10': 'NTLMSSP',
  '1.3.6.1.4.1.311.2.2.30': 'NEGOEX',
};

export const ETYPES: Record<number, string> = {
  1: 'des-cbc-crc (insecure)',
  3: 'des-cbc-md5 (insecure)',
  17: 'aes128-cts-hmac-sha1-96',
  18: 'aes256-cts-hmac-sha1-96',
  19: 'aes128-cts-hmac-sha256-128',
  20: 'aes256-cts-hmac-sha384-192',
  23: 'rc4-hmac (legacy)',
};

function encData(node: Der | undefined) {
  if (!node) return undefined;
  const seq = read(node.value, 0);
  const kids = children(seq);
  const etype = int(ctx(kids, 0));
  return { etype, etypeName: etype !== undefined ? ETYPES[etype] ?? `etype ${etype}` : undefined, kvno: int(ctx(kids, 1)) };
}

function decodeApReq(apreq: Der) {
  const seq = read(apreq.value, 0);
  const kids = children(seq);
  const optsNode = ctx(kids, 2);
  const bits = optsNode ? read(optsNode.value, 0).value : Buffer.alloc(0);
  const flags = bits[1] ?? 0;
  const apOptions = [flags & 0x40 ? 'use-session-key' : null, flags & 0x20 ? 'mutual-required' : null].filter(Boolean);
  const ticketApp = read(ctx(kids, 3)!.value, 0);
  const ticketKids = children(read(ticketApp.value, 0));
  const snameSeq = children(read(ctx(ticketKids, 2)!.value, 0));
  const nameType = int(ctx(snameSeq, 0));
  const names = children(read(ctx(snameSeq, 1)!.value, 0)).map((n) => n.value.toString('utf8'));
  const realm = str(ctx(ticketKids, 1));
  return {
    messageType: 'KRB_AP_REQ',
    apOptions,
    ticket: {
      realm,
      spn: `${names.join('/')}@${realm}`,
      nameType,
      encPart: encData(ctx(ticketKids, 3)),
    },
    authenticator: encData(ctx(kids, 4)),
  };
}

function decodeKrb5Mech(token: Buffer) {
  const app = read(token, 0);
  if (app.cls !== 1 || app.tagNum !== 0) throw new Error('not a GSS-API initial context token');
  const mechOidNode = read(app.value, 0);
  const tokId = app.value.readUInt16BE(mechOidNode.end);
  const inner = read(app.value, mechOidNode.end + 2);
  const tokType = tokId === 0x0100 ? 'AP-REQ' : tokId === 0x0200 ? 'AP-REP' : tokId === 0x0300 ? 'KRB-ERROR' : `0x${tokId.toString(16)}`;
  return { mech: oid(mechOidNode.value), tokType, ...(tokId === 0x0100 && inner.tagNum === 14 ? decodeApReq(inner) : {}) };
}

export function decodeNegotiateToken(b64: string) {
  const token = Buffer.from(b64, 'base64');
  const result: Record<string, unknown> = { bytes: token.length };
  try {
    if (token.subarray(0, 8).toString('latin1') === 'NTLMSSP\0') {
      return { ...result, format: 'NTLM', warning: 'Raw NTLM token - the client fell back to NTLM (usually: SPN missing or no Kerberos ticket).' };
    }
    const outer = read(token, 0);
    if (outer.cls === 1 && outer.tagNum === 0) {
      const mechOid = oid(read(outer.value, 0).value);
      if (mechOid === '1.3.6.1.5.5.2') {
        const afterOid = read(outer.value, 0).end;
        const negInit = read(outer.value, afterOid);
        const fields = children(read(negInit.value, 0));
        const mechTypes = ctx(fields, 0) ? children(read(ctx(fields, 0)!.value, 0)).map((n) => oid(n.value)) : [];
        const mechTokenNode = ctx(fields, 2);
        const mechToken = mechTokenNode ? read(mechTokenNode.value, 0).value : undefined;
        let kerberos: unknown;
        let mechTokenFormat = 'none';
        if (mechToken) {
          if (mechToken.subarray(0, 8).toString('latin1') === 'NTLMSSP\0') mechTokenFormat = 'NTLM';
          else {
            mechTokenFormat = 'Kerberos';
            kerberos = decodeKrb5Mech(mechToken);
          }
        }
        return {
          ...result,
          format: 'SPNEGO NegTokenInit',
          mechTypes: mechTypes.map((o) => ({ oid: o, name: OIDS[o] ?? 'unknown' })),
          mechTokenFormat,
          kerberos,
        };
      }
      return { ...result, format: `GSS-API (${OIDS[mechOid] ?? mechOid})`, kerberos: decodeKrb5Mech(token) };
    }
    if (outer.cls === 2 && outer.tagNum === 1) return { ...result, format: 'SPNEGO NegTokenResp (continuation)' };
    return { ...result, format: 'unknown' };
  } catch (e: any) {
    return { ...result, format: 'undecodable', error: e.message };
  }
}

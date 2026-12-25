// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// binary: byte buffers, hex, base64 and fixed-width integers.
//
// A bytes value is an immutable Uint8Array in the interpreter. Functions here
// return a new buffer rather than modifying their argument, except `binary::zero`
// and `binary::copy`, which exist to make a fresh one on purpose.
//
// Encoders are written out by hand instead of calling the host's base64, so the
// behaviour is the same everywhere and can be tested against a known table.

import { BadArg, safe, ok, index, int64, u64 } from './values.js';
import { ctEqual } from '../crypto/util.js';

const bytesOf = (v, what = 'value') => {
  if (!(v instanceof Uint8Array)) throw new BadArg('std::bad_arg', `${what} must be a bytes value`);
  return v;
};

const HEX = '0123456789abcdef';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function hexEncode(b) {
  let out = '';
  for (const x of b) out += HEX[x >> 4] + HEX[x & 15];
  return out;
}

function hexDecode(s) {
  if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = s.replace(/\s+/g, '');
  if (t.length % 2 !== 0) throw new BadArg('binary::bad_hex', 'hex text must have an even number of digits');
  if (/[^0-9a-fA-F]/.test(t)) throw new BadArg('binary::bad_hex', 'hex text has a character that is not a hex digit');
  const out = new Uint8Array(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function base64Encode(b) {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const b0 = b[i], b1 = i + 1 < b.length ? b[i + 1] : 0, b2 = i + 2 < b.length ? b[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < b.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < b.length ? B64[b2 & 63] : '=';
  }
  return out;
}

function base64Decode(s) {
  if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = s.replace(/\s+/g, '');
  if (/[^A-Za-z0-9+/=]/.test(t)) throw new BadArg('binary::bad_base64', 'text has a character that is not base64');
  if (t.length % 4 !== 0) throw new BadArg('binary::bad_base64', 'base64 text must have a length that is a multiple of 4');
  const pad = t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0;
  const body = t.slice(0, t.length - pad);
  if (body.includes('=')) throw new BadArg('binary::bad_base64', 'padding is only allowed at the end');
  const out = new Uint8Array((body.length * 3) >> 2);
  let acc = 0, bits = 0, o = 0;
  for (const ch of body) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new BadArg('binary::bad_base64', 'text has a character that is not base64');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // A canonical encoding leaves those low bits zero. Accepting them would mean
  // several different texts decode to the same bytes, so the check belongs here.
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) {
    throw new BadArg('binary::bad_base64', 'the padding bits are not zero');
  }
  return out;
}

const beBytes = (n, len) => {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(n & 0xffn); n >>= 8n; }
  return out;
};
const beValue = (b) => b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);

export function register(reg) {
  reg.define('binary::len', 1, safe((b) => BigInt(bytesOf(b).length)));
  reg.define('binary::get', 2, safe((b, i) => {
    const buf = bytesOf(b);
    const at = index(i);
    if (at >= buf.length) throw new BadArg('std::out_of_range', `index ${at} is out of range for length ${buf.length}`);
    return ok(BigInt(buf[at]));
  }));
  reg.define('binary::slice', 3, safe((b, start, end) => {
    const buf = bytesOf(b);
    const lo = index(start, 'start');
    const hi = index(end, 'end');
    if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
    if (hi > buf.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the buffer (${buf.length})`);
    return ok(buf.slice(lo, hi));
  }));
  reg.define('binary::concat', 2, safe((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    const out = new Uint8Array(x.length + y.length);
    out.set(x, 0);
    out.set(y, x.length);
    return out;
  }));
  reg.define('binary::repeat', 2, safe((b, n) => {
    const buf = bytesOf(b);
    const k = index(n, 'count');
    if (buf.length * k > 1 << 24) throw new BadArg('std::out_of_range', 'the repeated buffer would be too large');
    const out = new Uint8Array(buf.length * k);
    for (let i = 0; i < k; i++) out.set(buf, i * buf.length);
    return out;
  }));
  reg.define('binary::zero', 1, safe((n) => new Uint8Array(index(n, 'length'))));
  reg.define('binary::copy', 1, safe((b) => bytesOf(b).slice()));
  reg.define('binary::from_utf8', 1, safe((s) => {
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    // TextEncoder turns an unpaired surrogate into U+FFFD without saying so, so
    // the check happens here: text that is not UTF-8 encodable is an error.
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = s.charCodeAt(i + 1);
        if (!(d >= 0xdc00 && d <= 0xdfff)) throw new BadArg('binary::bad_utf8', 'text contains an unpaired surrogate');
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        throw new BadArg('binary::bad_utf8', 'text contains an unpaired surrogate');
      }
    }
    return new TextEncoder().encode(s);
  }));
  // Strict UTF-8: a byte sequence that is not valid UTF-8 is an error, not U+FFFD.
  reg.define('binary::to_utf8', 1, safe((b) => {
    const buf = bytesOf(b);
    // Validity decides first: bytes that are not UTF-8 at all are not text, and answering a NUL
    // question about them says the wrong thing about the input. A NUL is a valid codepoint a STRING
    // cannot carry, so it is the second refusal, and only a buffer that decoded cleanly gets it.
    let s;
    try {
      s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
    } catch {
      throw new BadArg('binary::bad_utf8', 'the bytes are not valid UTF-8');
    }
    if (buf.includes(0)) throw new BadArg('binary::nul_in_string', 'a string cannot carry a NUL byte; use bytes');
    return ok(s);
  }));
  reg.define('binary::hex_encode', 1, safe((b) => hexEncode(bytesOf(b))));
  reg.define('binary::hex_decode', 1, safe((s) => ok(hexDecode(s))));
  reg.define('binary::base64_encode', 1, safe((b) => base64Encode(bytesOf(b))));
  reg.define('binary::base64_decode', 1, safe((s) => ok(base64Decode(s))));
  reg.define('binary::xor', 2, safe((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    if (x.length !== y.length) throw new BadArg('binary::length', `cannot xor ${x.length} and ${y.length} bytes`);
    const out = new Uint8Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = x[i] ^ y[i];
    return ok(out);
  }));
  reg.define('binary::compare', 2, safe((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1n : 1n;
    return x.length === y.length ? 0n : x.length < y.length ? -1n : 1n;
  }));
  // Constant-time comparison of two byte strings: see docs/CRYPTO.md for what
  // that does and does not promise in JavaScript.
  reg.define('binary::equal_ct', 2, safe((a, b) => ctEqual(bytesOf(a, 'a'), bytesOf(b, 'b'))));
  reg.define('binary::u8', 1, safe((v) => {
    const x = int64(v);
    if (x < 0n || x > 255n) throw new BadArg('std::range', 'value does not fit in uint8');
    return new Uint8Array([Number(x)]);
  }));
  reg.define('binary::u32_be', 1, safe((v) => {
    const x = int64(v);
    if (x < 0n || x > 0xffffffffn) throw new BadArg('std::range', 'value does not fit in uint32');
    return beBytes(x, 4);
  }));
  reg.define('binary::u32_from_be', 1, safe((b) => {
    const buf = bytesOf(b);
    if (buf.length !== 4) throw new BadArg('binary::length', 'u32_from_be needs exactly 4 bytes');
    return ok(beValue(buf));
  }));
  reg.define('binary::u64_be', 1, safe((v) => {
    // The full uint64 range, matching u64_from_be; a signed int64 argument that
    // is negative is still refused.
    const x = u64(v);
    return beBytes(x, 8);
  }));
  reg.define('binary::u64_from_be', 1, safe((b) => {
    const buf = bytesOf(b);
    if (buf.length !== 8) throw new BadArg('binary::length', 'u64_from_be needs exactly 8 bytes');
    return ok(beValue(buf));
  }));
}

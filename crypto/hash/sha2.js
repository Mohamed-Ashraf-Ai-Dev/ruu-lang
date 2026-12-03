// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes } from '../util.js';

// The round constants are the fractional parts of square and cube roots of the first
// primes (FIPS 180-4, 4.2.2 / 5.3.3). Deriving them avoids a typo-prone 80-line table;
// the known-answer tests would catch any mistake.
function primes(n) {
  const out = [];
  for (let c = 2; out.length < n; c++) if (out.every((p) => c % p)) out.push(c);
  return out;
}
function iroot(n, k) {
  let lo = 0n, hi = 1n << BigInt(Math.ceil(n.toString(2).length / k) + 1);
  while (lo < hi) {
    const mid = (lo + hi + 1n) >> 1n;
    if (mid ** BigInt(k) <= n) lo = mid; else hi = mid - 1n;
  }
  return lo;
}
const P = primes(80).map(BigInt);
const M32 = 0xffffffffn, M64 = (1n << 64n) - 1n;
const K256 = P.slice(0, 64).map((p) => Number(iroot(p << 96n, 3) & M32));
const H256 = P.slice(0, 8).map((p) => Number(iroot(p << 64n, 2) & M32));
const K512 = P.map((p) => iroot(p << 192n, 3) & M64);
export const H512 = P.slice(0, 8).map((p) => iroot(p << 128n, 2) & M64);

const rotr32 = (x, n) => (x >>> n) | (x << (32 - n));

function pad(data, block, lenBytes) {
  const len = data.length;
  const total = Math.ceil((len + 1 + lenBytes) / block) * block;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[len] = 0x80;
  const bits = BigInt(len) * 8n;
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(total - 8, bits & M64);
  if (lenBytes === 16) dv.setBigUint64(total - 16, bits >> 64n);
  return dv;
}

export function sha256(data) {
  assertBytes(data, 'data');
  const dv = pad(data, 64, 8);
  const h = Uint32Array.from(H256);
  const w = new Uint32Array(64);
  for (let off = 0; off < dv.byteLength; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + 4 * i);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  const out = new Uint8Array(32);
  const o = new DataView(out.buffer);
  h.forEach((x, i) => o.setUint32(4 * i, x));
  return out;
}
sha256.blockSize = 64; sha256.outLen = 32;

const rotr64 = (x, n) => ((x >> n) | (x << (64n - n))) & M64;

export function sha512(data) {
  assertBytes(data, 'data');
  const dv = pad(data, 128, 16);
  const h = H512.slice();
  const w = new Array(80);
  for (let off = 0; off < dv.byteLength; off += 128) {
    for (let i = 0; i < 16; i++) w[i] = dv.getBigUint64(off + 8 * i);
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & M64;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const t1 = (hh + S1 + ((e & f) ^ (~e & M64 & g)) + K512[i] + w[i]) & M64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) & M64;
      hh = g; g = f; f = e; e = (d + t1) & M64; d = c; c = b; b = a; a = (t1 + t2) & M64;
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => { h[i] = (h[i] + x) & M64; });
  }
  const out = new Uint8Array(64);
  const o = new DataView(out.buffer);
  h.forEach((x, i) => o.setBigUint64(8 * i, x));
  return out;
}
sha512.blockSize = 128; sha512.outLen = 64;

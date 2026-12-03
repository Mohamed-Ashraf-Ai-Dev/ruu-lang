// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat, ctEqual, CryptoError, AuthenticationError } from '../util.js';

// AES-256 and GCM (NIST SP 800-38D). Reference quality: the S-box lookups and BigInt
// GHASH are not constant-time, so do not use this where an attacker can time it.

const SBOX = new Uint8Array(256);
{
  // Build the S-box from its definition (inverse in GF(2^8) plus the affine map).
  const rotl8 = (x, n) => ((x << n) | (x >> (8 - n))) & 0xff;
  let p = 1, q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x11b : 0)) & 0xff;
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    SBOX[p] = q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63;
  } while (p !== 1);
  SBOX[0] = 0x63;
}
const xtime = (x) => ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;

function expandKey(key) {
  const w = new Uint8Array(240);
  w.set(key);
  let rcon = 1;
  for (let i = 8; i < 60; i++) {
    let t = w.slice(4 * (i - 1), 4 * i);
    if (i % 8 === 0) {
      t = Uint8Array.of(SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]);
      rcon = xtime(rcon);
    } else if (i % 8 === 4) t = t.map((b) => SBOX[b]);
    for (let j = 0; j < 4; j++) w[4 * i + j] = w[4 * (i - 8) + j] ^ t[j];
  }
  return w;
}

function encryptBlock(rk, input) {
  const s = Uint8Array.from(input);
  const addKey = (r) => { for (let i = 0; i < 16; i++) s[i] ^= rk[16 * r + i]; };
  addKey(0);
  for (let r = 1; r <= 14; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    // ShiftRows on the column-major state.
    const t = Uint8Array.from(s);
    for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) s[4 * c + row] = t[4 * ((c + row) % 4) + row];
    if (r < 14) {
      for (let c = 0; c < 4; c++) {
        const a = s.subarray(4 * c, 4 * c + 4);
        const [a0, a1, a2, a3] = a;
        const all = a0 ^ a1 ^ a2 ^ a3;
        a[0] = a0 ^ all ^ xtime(a0 ^ a1);
        a[1] = a1 ^ all ^ xtime(a1 ^ a2);
        a[2] = a2 ^ all ^ xtime(a2 ^ a3);
        a[3] = a3 ^ all ^ xtime(a3 ^ a0);
      }
    }
    addKey(r);
  }
  return s;
}

export const aes256EncryptBlock = (key, block) => {
  if (key.length !== 32 || block.length !== 16) throw new CryptoError('AES-256 needs a 32-byte key and a 16-byte block');
  return encryptBlock(expandKey(key), block);
};

const toBig = (b) => b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);
const fromBig = (n) => { const o = new Uint8Array(16); for (let i = 15; i >= 0; i--) { o[i] = Number(n & 0xffn); n >>= 8n; } return o; };
const R = 0xe1n << 120n;

function gmul(x, y) {
  let z = 0n, v = y;
  for (let i = 127; i >= 0; i--) {
    if ((x >> BigInt(i)) & 1n) z ^= v;
    v = v & 1n ? (v >> 1n) ^ R : v >> 1n;
  }
  return z;
}

function ghash(h, aad, ct) {
  const pad = (b) => concat(b, new Uint8Array((16 - (b.length % 16)) % 16));
  const lens = new Uint8Array(16);
  const dv = new DataView(lens.buffer);
  dv.setBigUint64(0, BigInt(aad.length) * 8n);
  dv.setBigUint64(8, BigInt(ct.length) * 8n);
  const data = concat(pad(aad), pad(ct), lens);
  let y = 0n;
  for (let off = 0; off < data.length; off += 16) y = gmul(y ^ toBig(data.subarray(off, off + 16)), h);
  return y;
}

function ctr(rk, j0, data) {
  const out = new Uint8Array(data.length);
  const cb = Uint8Array.from(j0);
  const dv = new DataView(cb.buffer);
  for (let off = 0; off < data.length; off += 16) {
    dv.setUint32(12, (dv.getUint32(12) + 1) >>> 0); // inc32
    const ks = encryptBlock(rk, cb);
    for (let i = 0; i < Math.min(16, data.length - off); i++) out[off + i] = data[off + i] ^ ks[i];
  }
  return out;
}

function setup(key, nonce) {
  assertBytes(key, 'key'); assertBytes(nonce, 'nonce');
  if (key.length !== 32) throw new CryptoError('AES-256-GCM key must be 32 bytes');
  if (nonce.length !== 12) throw new CryptoError('AES-256-GCM nonce must be 12 bytes');
  const rk = expandKey(key);
  const h = toBig(encryptBlock(rk, new Uint8Array(16)));
  const j0 = concat(nonce, Uint8Array.of(0, 0, 0, 1));
  return { rk, h, j0 };
}
const tagOf = ({ rk, h, j0 }, aad, ct) => fromBig(ghash(h, aad, ct) ^ toBig(encryptBlock(rk, j0)));

export function aes256gcmSeal(key, nonce, plaintext, aad = new Uint8Array(0)) {
  assertBytes(plaintext, 'plaintext'); assertBytes(aad, 'aad');
  const st = setup(key, nonce);
  const ct = ctr(st.rk, st.j0, plaintext);
  return concat(ct, tagOf(st, aad, ct));
}

export function aes256gcmOpen(key, nonce, sealed, aad = new Uint8Array(0)) {
  assertBytes(sealed, 'sealed'); assertBytes(aad, 'aad');
  const st = setup(key, nonce);
  if (sealed.length < 16) throw new AuthenticationError('authentication failed');
  const ct = sealed.subarray(0, sealed.length - 16);
  if (!ctEqual(tagOf(st, aad, ct), sealed.subarray(sealed.length - 16))) throw new AuthenticationError('authentication failed');
  return ctr(st.rk, st.j0, ct);
}

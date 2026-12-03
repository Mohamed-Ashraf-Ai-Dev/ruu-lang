// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat, le64, ctEqual, CryptoError, AuthenticationError } from '../util.js';

// RFC 8439. The caller supplies the nonce; a (key, nonce) pair must never be used twice.
const rotl = (x, n) => (x << n) | (x >>> (32 - n));

function block(key, counter, nonce) {
  const kv = new DataView(key.buffer, key.byteOffset, 32), nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  const init = new Uint32Array(16);
  init.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
  for (let i = 0; i < 8; i++) init[4 + i] = kv.getUint32(4 * i, true);
  init[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) init[13 + i] = nv.getUint32(4 * i, true);
  const x = init.slice();
  const qr = (a, b, c, d) => {
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 16);
    x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 12);
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 8);
    x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 7);
  };
  for (let i = 0; i < 10; i++) {
    qr(0, 4, 8, 12); qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15);
    qr(0, 5, 10, 15); qr(1, 6, 11, 12); qr(2, 7, 8, 13); qr(3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(4 * i, (x[i] + init[i]) >>> 0, true);
  return out;
}

export function chacha20Xor(key, nonce, counter, data) {
  // Validated here as well as in seal/open: this function is exported, and a
  // short key must be a CryptoError rather than a host RangeError.
  assertBytes(key, 'key'); assertBytes(nonce, 'nonce'); assertBytes(data, 'data');
  if (key.length !== 32) throw new CryptoError('ChaCha20 key must be 32 bytes');
  if (nonce.length !== 12) throw new CryptoError('ChaCha20 nonce must be 12 bytes');
  if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) throw new CryptoError('ChaCha20 counter must be a uint32');
  const out = new Uint8Array(data.length);
  for (let off = 0, c = counter; off < data.length; off += 64, c++) {
    const ks = block(key, c, nonce);
    const n = Math.min(64, data.length - off);
    for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ ks[i];
  }
  return out;
}

const P1305 = (1n << 130n) - 5n;
const leToBig = (b) => b.reduceRight((acc, x) => (acc << 8n) | BigInt(x), 0n);

export function poly1305(key, msg) {
  assertBytes(key, 'key'); assertBytes(msg, 'message');
  if (key.length !== 32) throw new CryptoError('Poly1305 key must be 32 bytes');
  const r = leToBig(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = leToBig(key.subarray(16, 32));
  let acc = 0n;
  for (let off = 0; off < msg.length; off += 16) {
    const chunk = msg.subarray(off, off + 16);
    acc = ((acc + leToBig(chunk) + (1n << BigInt(8 * chunk.length))) * r) % P1305;
  }
  const tag = (acc + s) & ((1n << 128n) - 1n);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = Number((tag >> BigInt(8 * i)) & 0xffn);
  return out;
}

const pad16 = (b) => new Uint8Array((16 - (b.length % 16)) % 16);
function tagFor(key, nonce, aad, ct) {
  const otk = block(key, 0, nonce).subarray(0, 32);
  return poly1305(otk, concat(aad, pad16(aad), ct, pad16(ct), le64(aad.length), le64(ct.length)));
}

function check(key, nonce) {
  assertBytes(key, 'key'); assertBytes(nonce, 'nonce');
  if (key.length !== 32) throw new CryptoError('ChaCha20-Poly1305 key must be 32 bytes');
  if (nonce.length !== 12) throw new CryptoError('ChaCha20-Poly1305 nonce must be 12 bytes');
}

// Returns ciphertext || 16-byte tag.
export function chacha20poly1305Seal(key, nonce, plaintext, aad = new Uint8Array(0)) {
  check(key, nonce); assertBytes(plaintext, 'plaintext'); assertBytes(aad, 'aad');
  const ct = chacha20Xor(key, nonce, 1, plaintext);
  return concat(ct, tagFor(key, nonce, aad, ct));
}

// The tag is verified before any plaintext is produced.
export function chacha20poly1305Open(key, nonce, sealed, aad = new Uint8Array(0)) {
  check(key, nonce); assertBytes(sealed, 'sealed'); assertBytes(aad, 'aad');
  if (sealed.length < 16) throw new AuthenticationError('authentication failed');
  const ct = sealed.subarray(0, sealed.length - 16);
  if (!ctEqual(tagFor(key, nonce, aad, ct), sealed.subarray(sealed.length - 16))) throw new AuthenticationError('authentication failed');
  return chacha20Xor(key, nonce, 1, ct);
}

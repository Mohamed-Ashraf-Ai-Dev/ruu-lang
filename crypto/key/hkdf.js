// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat, CryptoError } from '../util.js';
import { hmac } from '../mac/hmac.js';

// RFC 5869.
export function hkdfExtract(hash, salt, ikm) {
  const s = salt && salt.length ? salt : new Uint8Array(hash.outLen);
  return hmac(hash, s, ikm);
}

export function hkdfExpand(hash, prk, info, length) {
  assertBytes(prk, 'prk'); assertBytes(info, 'info');
  if (prk.length < hash.outLen) throw new CryptoError('HKDF PRK is shorter than the hash output');
  if (!Number.isInteger(length) || length < 0 || length > 255 * hash.outLen) throw new CryptoError('HKDF output length out of range');
  const out = new Uint8Array(length);
  let t = new Uint8Array(0);
  for (let i = 1, o = 0; o < length; i++) {
    t = hmac(hash, prk, concat(t, info, Uint8Array.of(i)));
    out.set(t.subarray(0, Math.min(t.length, length - o)), o);
    o += t.length;
  }
  return out;
}

export const hkdf = (hash, ikm, salt, info, length) => hkdfExpand(hash, hkdfExtract(hash, salt, ikm), info, length);

// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Byte helpers shared by every primitive. Nothing here depends on a platform crypto API.

export class CryptoError extends Error {}

// A tag that does not verify is an expected outcome of open(), not a bug in the
// caller or the library, so it has its own type: std/crypto.js turns exactly
// this into `none` and lets every other CryptoError trap.
export class AuthenticationError extends CryptoError {}

export function assertBytes(x, name = 'value') {
  if (!(x instanceof Uint8Array)) throw new TypeError(`${name} must be a Uint8Array`);
}

export const utf8 = (s) => new TextEncoder().encode(s);

export const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function fromHex(s) {
  const clean = s.replace(/\s+/g, '');
  if (clean.length % 2 || /[^0-9a-fA-F]/.test(clean)) throw new CryptoError('invalid hex string');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Compares without exiting at the first difference. Only the lengths are allowed to leak.
export function ctEqual(a, b) {
  assertBytes(a, 'a'); assertBytes(b, 'b');
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// The same comparison for text and hex, which are the two forms a secret usually
// arrives in. Both encode first, so the byte length (not the string length) is
// what leaks.
export const ctEqualString = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') throw new TypeError('ctEqualString needs two strings');
  return ctEqual(utf8(a), utf8(b));
};

export const ctEqualHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') throw new TypeError('ctEqualHex needs two strings');
  return ctEqual(fromHex(a), fromHex(b));
};

// Best effort only: the JS engine may have copied the buffer already.
export function wipe(b) { b.fill(0); }

export const le32 = (n) => { const o = new Uint8Array(4); new DataView(o.buffer).setUint32(0, n, true); return o; };
export const le64 = (n) => { const o = new Uint8Array(8); new DataView(o.buffer).setBigUint64(0, BigInt(n), true); return o; };

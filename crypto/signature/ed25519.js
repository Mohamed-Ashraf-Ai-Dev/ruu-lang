// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { assertBytes, concat, ctEqual, wipe, CryptoError } from '../util.js';
import { sha512 } from '../hash/sha2.js';
import { randomBytes } from '../random/random.js';

// Ed25519 per RFC 8032. Arithmetic is BigInt, so it is NOT constant-time: keep signing
// on a machine where nobody can time it, or wait for the native backend.

const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const mod = (a, m = P) => ((a % m) + m) % m;
function pow(b, e, m = P) {
  let r = 1n; b = mod(b, m);
  for (; e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; }
  return r;
}
const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

function recoverX(y, sign) {
  if (y >= P) return null;
  const x2 = mod((y * y - 1n) * inv(D * y * y + 1n));
  if (x2 === 0n) return sign ? null : 0n;
  let x = pow(x2, (P + 3n) / 8n);
  if (mod(x * x - x2) !== 0n) x = mod(x * SQRT_M1);
  if (mod(x * x - x2) !== 0n) return null;
  return (x & 1n) !== BigInt(sign) ? P - x : x;
}

const BY = mod(4n * inv(5n));
const B = [recoverX(BY, 0), BY, 1n, mod(recoverX(BY, 0) * BY)]; // extended coordinates X, Y, Z, T
const ID = [0n, 1n, 1n, 0n];

function add(p, q) {
  const A = mod((p[1] - p[0]) * (q[1] - q[0])), Bb = mod((p[1] + p[0]) * (q[1] + q[0]));
  const C = mod(p[3] * 2n * D * q[3]), Dd = mod(p[2] * 2n * q[2]);
  const E = Bb - A, F = Dd - C, G = Dd + C, H = Bb + A;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}
function mul(s, p) {
  let r = ID, q = p;
  for (; s > 0n; s >>= 1n) { if (s & 1n) r = add(r, q); q = add(q, q); }
  return r;
}
const eq = (p, q) => mod(p[0] * q[2] - q[0] * p[2]) === 0n && mod(p[1] * q[2] - q[1] * p[2]) === 0n;
// A point whose order divides 8. An honest key is never one, and a public key or
// R of small order makes a forgery trivial (order 1 accepts any message), so
// verification refuses them.
const smallOrder = (p) => eq(mul(8n, p), ID);

function encode(p) {
  const zi = inv(p[2]);
  const x = mod(p[0] * zi), y = mod(p[1] * zi);
  return numToLe(y | ((x & 1n) << 255n), 32);
}
function decode(b) {
  const n = leToNum(b);
  const sign = Number(n >> 255n);
  const y = n & ((1n << 255n) - 1n);
  const x = recoverX(y, sign);
  return x === null ? null : [x, y, 1n, mod(x * y)];
}
function leToNum(b) { return b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n); }
function numToLe(n, len) { const o = new Uint8Array(len); for (let i = 0; i < len; i++) { o[i] = Number(n & 0xffn); n >>= 8n; } return o; }

function expandSeed(seed) {
  const h = sha512(seed);
  const a = leToNum(h.subarray(0, 32));
  const s = (a & ((1n << 254n) - 8n)) | (1n << 254n); // clamp: clear low 3 bits, set bit 254
  return { s, prefix: h.subarray(32) };
}

export function publicKeyFromSeed(seed) {
  assertBytes(seed, 'seed');
  if (seed.length !== 32) throw new CryptoError('Ed25519 seed must be 32 bytes');
  return encode(mul(expandSeed(seed).s, B));
}

export function generateKeyPair() {
  const seed = randomBytes(32);
  return { seed, publicKey: publicKeyFromSeed(seed) };
}

export function sign(seed, message) {
  assertBytes(seed, 'seed'); assertBytes(message, 'message');
  if (seed.length !== 32) throw new CryptoError('Ed25519 seed must be 32 bytes');
  const { s, prefix } = expandSeed(seed);
  const A = encode(mul(s, B));
  const r = mod(leToNum(sha512(concat(prefix, message))), L);
  const R = encode(mul(r, B));
  const k = mod(leToNum(sha512(concat(R, A, message))), L);
  return concat(R, numToLe(mod(r + k * s, L), 32));
}

// Strict: rejects non-canonical encodings, S >= L and small-order points, which
// closes signature malleability and the trivial forgeries a small-order key allows.
export function verify(publicKey, message, signature) {
  assertBytes(publicKey, 'publicKey'); assertBytes(message, 'message'); assertBytes(signature, 'signature');
  if (publicKey.length !== 32 || signature.length !== 64) return false;
  const A = decode(publicKey), R = decode(signature.subarray(0, 32));
  const S = leToNum(signature.subarray(32));
  if (!A || !R || S >= L) return false;
  if (smallOrder(A) || smallOrder(R)) return false;
  const k = mod(leToNum(sha512(concat(signature.subarray(0, 32), publicKey, message))), L);
  return eq(mul(S, B), add(R, mul(k, A)));
}

export { wipe, ctEqual };

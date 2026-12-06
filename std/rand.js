// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// rand: a seedable pseudo-random generator.
//
// The generator is xoshiro256** (Blackman and Vigna, 2018): 64-bit output, 2^256 - 1
// period, and it passes the usual statistical test batteries. It is seeded through
// splitmix64 from the operating system's entropy source on first use, and rand::seed makes
// the whole sequence repeatable: the same seed gives the same numbers on every backend,
// which is what a test or a replayable simulation needs.
//
// Stated quality, so nobody has to guess:
//   * Not cryptographic. An observer who sees a few outputs can predict the rest. For keys,
//     tokens, nonces, salts and anything an attacker must not guess, use crypto::random_bytes
//     or crypto::random_secret, which come from the OS CSPRNG.
//   * Uniform, not modulo-biased: rand::int_in and rand::pick reject the short tail of the
//     64-bit range instead of taking a remainder, so every value in the range is equally likely.
//   * One global stream per program. Two threads drawing at once interleave; a program that
//     needs independent streams should seed its own generator per thread with rand::seed.

import { BadArg, safe, int64, index } from './values.js';

const M64 = (1n << 64n) - 1n;
const TWO64 = 1n << 64n;
const rotl = (x, k) => ((x << k) | (x >> (64n - k))) & M64;

const state = [0n, 0n, 0n, 0n];
let seeded = false;

function seedState(seed) {
  let x = BigInt.asUintN(64, seed);
  for (let i = 0; i < 4; i++) {
    x = (x + 0x9E3779B97F4A7C15n) & M64;
    let z = x;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64;
    state[i] = z ^ (z >> 31n);
  }
  seeded = true;
}

function osSeed() {
  const b = new Uint8Array(8);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(b);
  } else {
    for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
  }
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]);
  return v;
}

function next() {
  if (!seeded) seedState(osSeed());
  const result = (rotl((state[1] * 5n) & M64, 7n) * 9n) & M64;
  const t = (state[1] << 17n) & M64;
  state[2] ^= state[0];
  state[3] ^= state[1];
  state[1] ^= state[2];
  state[0] ^= state[3];
  state[2] ^= t;
  state[3] = rotl(state[3], 45n);
  return result;
}

// A uniform value in [0, range), 1 <= range <= 2^64, without modulo bias.
function uniform(range) {
  if (range === TWO64) return next();
  const limit = TWO64 - (TWO64 % range);
  for (;;) {
    const x = next();
    if (x < limit) return x % range;
  }
}

export function register(reg) {
  reg.define('rand::seed', 1, safe((s) => {
    seedState(int64(s));
    return undefined; // unit
  }));
  reg.define('rand::int_in', 2, safe((lo, hi) => {
    const a = int64(lo), b = int64(hi);
    if (a > b) throw new BadArg('std::bad_arg', `int_in needs low <= high, got ${a} > ${b}`);
    const range = b - a + 1n;
    return { $e: 'Result', tag: 'Ok', vals: [a + uniform(range)] };
  }));
  reg.define('rand::pick', 1, safe((n) => {
    const k = int64(n);
    if (k <= 0n) throw new BadArg('std::bad_arg', `pick needs a count above zero, got ${k}`);
    return { $e: 'Result', tag: 'Ok', vals: [uniform(BigInt(k))] };
  }));
  reg.define('rand::float01', 0, safe(() => Number(next() >> 11n) / 9007199254740992));
  reg.define('rand::bool', 0, safe(() => (next() & 1n) === 1n));
  reg.define('rand::shuffle_int', 1, safe((v) => {
    const items = v && v.$vec ? v.$vec : null;
    if (!items) throw new BadArg('std::bad_arg', 'shuffle_int needs a Vec<int64>');
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Number(uniform(BigInt(i + 1)));
      const t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return { $vec: out };
  }));
}

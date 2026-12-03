// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// math: integer helpers, rounding, and exact decimal arithmetic.
//
// Division and rounding never happen silently: every function that could round
// takes an explicit scale and an explicit rounding mode, and returns Result.
// Rounding modes: down (toward zero), up (away from zero), floor, ceil,
// half_up, half_down, half_even. They mean the same thing here as in the
// interpreter's div_round.

import {
  BadArg, safe, ok, index, int64, decimal, dec, decFromText, decToText, decAlign,
  decRescale, roundDiv, ROUNDING_MODES, I64_MIN, I64_MAX,
} from './values.js';
import { fdPow } from './fdpow.js';

const absInt = (v) => {
  const x = int64(v);
  if (x === I64_MIN) throw new BadArg('std::overflow', 'the absolute value of int64 min does not fit in int64');
  return x < 0n ? -x : x;
};

// The magnitude of an int64 as a non-negative BigInt. int64 min has no int64
// magnitude, but gcd and lcm only need it on the way to a result that may still
// fit, so they use this instead of absInt.
const magnitude = (v) => {
  const x = int64(v);
  return x < 0n ? -x : x;
};

const gcd2 = (a, b) => {
  let x = magnitude(a), y = magnitude(b);
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x;
};

// Integer power with an explicit overflow check instead of wrapping.
function powInt(base, exp) {
  let b = int64(base);
  const e = index(exp, 'exponent');
  if (b === 0n) return e === 0 ? 1n : 0n;
  if (b === 1n) return 1n;
  if (b === -1n) return e % 2 === 0 ? 1n : -1n;
  if (e > 63) throw new BadArg('std::overflow', 'exponent is too large for an exact int64 result');
  let acc = 1n;
  let n = BigInt(e);
  while (n > 0n) {
    if (n & 1n) {
      acc *= b;
      if (acc < I64_MIN || acc > I64_MAX) throw new BadArg('std::overflow', 'integer power overflows int64');
    }
    n >>= 1n;
    if (n > 0n) {
      b *= b;
      if (b < I64_MIN || b > I64_MAX) throw new BadArg('std::overflow', 'integer power overflows int64');
    }
  }
  return acc;
}

// int64 min divided by -1 is 2^63, which has no int64 spelling: the quotient is refused
// like any other overflow. The remainder in that case is 0 and stays valid.
function quot(q) {
  if (q > I64_MAX) throw new BadArg('std::overflow', 'integer division overflows int64');
  return q;
}
function divMod(a, b, mode) {
  const x = int64(a), y = int64(b);
  if (y === 0n) throw new BadArg('std::div_zero', 'division by zero');
  const q = x / y, r = x % y;
  if (r === 0n) return [q, 0n];
  const sign = (x < 0n) !== (y < 0n) ? -1n : 1n;
  switch (mode) {
    case 'trunc': return [q, r];
    case 'floor': return sign < 0n ? [q - 1n, r + y] : [q, r];
    case 'ceil': return sign > 0n ? [q + 1n, r - y] : [q, r];
    case 'euclid': {
      // Euclidean: the remainder is never negative.
      if (r < 0n) return y > 0n ? [q - 1n, r + y] : [q + 1n, r - y];
      return [q, r];
    }
    default: throw new BadArg('std::bad_arg', `unknown division mode "${mode}"`);
  }
}

export function register(reg) {
  // ---- sign and magnitude ----
  reg.define('math::abs_int', 1, safe((v) => ok(absInt(v))));
  reg.define('math::abs_float', 1, safe((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadArg('std::bad_arg', 'abs_float needs a finite float64');
    return Math.abs(v);
  }));
  reg.define('math::abs_decimal', 1, safe((v) => {
    decimal(v);
    return dec(v.u < 0n ? -v.u : v.u, v.s, v.m);
  }));
  reg.define('math::sign_int', 1, safe((v) => {
    const x = int64(v);
    return x > 0n ? 1n : x < 0n ? -1n : 0n;
  }));
  reg.define('math::sign_decimal', 1, safe((v) => {
    decimal(v);
    return v.u > 0n ? 1n : v.u < 0n ? -1n : 0n;
  }));

  // ---- min / max / clamp ----
  reg.define('math::min_int', 2, safe((a, b) => (int64(a) <= int64(b) ? int64(a) : int64(b))));
  reg.define('math::max_int', 2, safe((a, b) => (int64(a) >= int64(b) ? int64(a) : int64(b))));
  reg.define('math::min_float', 2, safe((a, b) => {
    if (typeof a !== 'number' || typeof b !== 'number') throw new BadArg('std::bad_arg', 'min_float needs float64 values');
    return Math.min(a, b);
  }));
  reg.define('math::max_float', 2, safe((a, b) => {
    if (typeof a !== 'number' || typeof b !== 'number') throw new BadArg('std::bad_arg', 'max_float needs float64 values');
    return Math.max(a, b);
  }));
  reg.define('math::clamp_int', 3, safe((x, lo, hi) => {
    const v = int64(x), l = int64(lo), h = int64(hi);
    if (l > h) throw new BadArg('std::bad_arg', 'clamp bounds are reversed');
    return ok(v < l ? l : v > h ? h : v);
  }));
  reg.define('math::min_decimal', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y] = decAlign(a, b);
    return x <= y ? a : b;
  }));
  reg.define('math::max_decimal', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y] = decAlign(a, b);
    return x >= y ? a : b;
  }));

  // ---- powers and parity ----
  reg.define('math::pow_int', 2, safe((b, e) => ok(powInt(b, e))));
  reg.define('math::pow_float', 2, safe((b, e) => {
    if (typeof b !== 'number' || typeof e !== 'number') throw new BadArg('std::bad_arg', 'pow_float needs float64 values');
    const r = fdPow(b, e);
    if (!Number.isFinite(r)) throw new BadArg('std::range', 'pow_float result is not finite');
    return r;
  }));
  reg.define('math::sqrt_float', 1, safe((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new BadArg('std::bad_arg', 'sqrt_float needs a non-negative finite float64');
    return Math.sqrt(v);
  }));
  reg.define('math::is_even', 1, safe((v) => int64(v) % 2n === 0n));
  reg.define('math::is_odd', 1, safe((v) => int64(v) % 2n !== 0n));

  // ---- gcd / lcm ----
  reg.define('math::gcd', 2, safe((a, b) => {
    const g = gcd2(a, b);
    // Only gcd(int64 min, 0) reaches 2^63, and that has no int64 spelling.
    if (g > I64_MAX) throw new BadArg('std::overflow', 'greatest common divisor does not fit in int64');
    return ok(g);
  }));
  reg.define('math::lcm', 2, safe((a, b) => {
    const g = gcd2(a, b);
    if (g === 0n) return ok(0n);
    const l = (magnitude(a) / g) * magnitude(b);
    if (l > I64_MAX) throw new BadArg('std::overflow', 'least common multiple overflows int64');
    return ok(l);
  }));

  // ---- integer division with explicit rules ----
  reg.define('math::div_floor', 2, safe((a, b) => ok(quot(divMod(a, b, 'floor')[0]))));
  reg.define('math::div_ceil', 2, safe((a, b) => ok(quot(divMod(a, b, 'ceil')[0]))));
  reg.define('math::div_trunc', 2, safe((a, b) => ok(quot(divMod(a, b, 'trunc')[0]))));
  reg.define('math::div_euclid', 2, safe((a, b) => ok(quot(divMod(a, b, 'euclid')[0]))));
  reg.define('math::rem_trunc', 2, safe((a, b) => ok(divMod(a, b, 'trunc')[1])));
  reg.define('math::rem_euclid', 2, safe((a, b) => ok(divMod(a, b, 'euclid')[1])));
  reg.define('math::div_rem', 2, safe((a, b) => {
    const [q, r] = divMod(a, b, 'trunc');
    quot(q);
    return ok({ $t: [q, r] });
  }));

  // ---- rounding modes on exact numbers ----
  reg.define('math::round_dec', 3, safe((v, scale, mode) => {
    decimal(v);
    if (typeof mode !== 'string') throw new BadArg('std::bad_arg', 'rounding mode must be a string');
    if (!ROUNDING_MODES.includes(mode)) throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
    return ok(decRescale(v, scale, mode));
  }));
  reg.define('math::trunc_dec', 1, safe((v) => {
    decimal(v);
    return ok(dec(v.u / 10n ** BigInt(v.s), 0, v.m));
  }));
  reg.define('math::rounding_modes', 0, safe(() => ({ $vec: ROUNDING_MODES.slice() })));

  // ---- decimal helpers ----
  reg.define('math::decimal_parse', 1, safe((s) => ok(decFromText(s))));
  reg.define('math::decimal_format', 1, safe((v) => decToText(decimal(v))));
  reg.define('math::decimal_scale', 1, safe((v) => BigInt(decimal(v).s)));
  reg.define('math::decimal_compare', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y] = decAlign(a, b);
    return x < y ? -1n : x > y ? 1n : 0n;
  }));
  reg.define('math::decimal_is_zero', 1, safe((v) => decimal(v).u === 0n));
  reg.define('math::decimal_is_negative', 1, safe((v) => decimal(v).u < 0n));
  reg.define('math::decimal_rescale', 3, safe((v, scale, mode) => {
    decimal(v);
    if (typeof mode !== 'string' || !ROUNDING_MODES.includes(mode)) throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
    return ok(decRescale(v, scale, mode));
  }));
  reg.define('math::decimal_add', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y, s] = decAlign(a, b);
    return dec(x + y, s, a.m || b.m);
  }));
  reg.define('math::decimal_sub', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y, s] = decAlign(a, b);
    return dec(x - y, s, a.m || b.m);
  }));
  // Multiplication and division of exact numbers. Division must name its scale
  // and its rounding rule, exactly like the language's div_round.
  reg.define('math::decimal_mul', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const s = a.s + b.s;
    if (s > 38) throw new BadArg('std::bad_scale', 'product scale is too large (max 38)');
    return dec(a.u * b.u, s, a.m || b.m);
  }));
  reg.define('math::decimal_div', 4, safe((a, b, scale, mode) => {
    decimal(a); decimal(b);
    const s = index(scale, 'scale');
    if (s > 38) throw new BadArg('std::bad_scale', 'scale is too large (max 38)');
    if (typeof mode !== 'string' || !ROUNDING_MODES.includes(mode)) throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
    if (b.u === 0n) throw new BadArg('std::div_zero', 'division by zero');
    const u = roundDiv(a.u * 10n ** BigInt(b.s + s), b.u * 10n ** BigInt(a.s), mode);
    return ok(dec(u, s, a.m && !b.m));
  }));
  reg.define('math::decimal_abs_diff', 2, safe((a, b) => {
    decimal(a); decimal(b);
    const [x, y, s] = decAlign(a, b);
    const d = x - y;
    return dec(d < 0n ? -d : d, s, a.m || b.m);
  }));
}

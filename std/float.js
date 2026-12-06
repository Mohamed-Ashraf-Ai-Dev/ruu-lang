// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// float: the exact side of IEEE-754 float64.
//
// Everything here is an IEEE-754 operation that a machine instruction computes exactly:
// floor, ceil, trunc, round-to-nearest, abs, sign, sqrt, the classification predicates, the
// constants, lerp and clamp. Two engines cannot disagree about them, so the value a program
// prints is the same on the interpreter, the js backend, native and wasm.
//
// The transcendental functions are deliberately NOT here. sin, cos, tan, asin, acos, atan,
// atan2, exp, exp2, log, log2, log10, pow, cbrt, hypot, deg_to_rad and rad_to_deg live in the
// plain-Ruu module `fmath` (`import fmath;`), where one implementation runs on every backend.
// Asking each backend's own libm would make exp(1.0) differ in the last bit between them,
// which is not something this language does.
//
// Nothing here traps; a NaN in gives a NaN out.

import { BadArg, safe } from './values.js';

const num = (v, what = 'value') => {
  if (typeof v !== 'number') throw new BadArg('std::bad_arg', `${what} must be a float64`);
  return v;
};

const sign = (x) => {
  if (Number.isNaN(x)) return x;
  if (x > 0) return 1;
  if (x < 0) return -1;
  return x; // +-0 keeps its sign
};

export function register(reg) {
  // ---- constants ----
  reg.define('float::pi', 0, safe(() => Math.PI));
  reg.define('float::e', 0, safe(() => Math.E));
  reg.define('float::epsilon', 0, safe(() => Number.EPSILON));
  reg.define('float::max_value', 0, safe(() => Number.MAX_VALUE));
  reg.define('float::min_positive', 0, safe(() => Number.MIN_VALUE));
  reg.define('float::infinity', 0, safe(() => Infinity));
  reg.define('float::nan', 0, safe(() => NaN));

  // ---- classification ----
  reg.define('float::is_nan', 1, safe((x) => Number.isNaN(num(x))));
  reg.define('float::is_finite', 1, safe((x) => Number.isFinite(num(x))));
  reg.define('float::is_infinite', 1, safe((x) => !Number.isNaN(num(x)) && !Number.isFinite(num(x))));
  reg.define('float::sign', 1, safe((x) => sign(num(x))));

  // ---- exact operations ----
  reg.define('float::abs', 1, safe((x) => Math.abs(num(x))));
  reg.define('float::floor', 1, safe((x) => Math.floor(num(x))));
  reg.define('float::ceil', 1, safe((x) => Math.ceil(num(x))));
  reg.define('float::trunc', 1, safe((x) => Math.trunc(num(x))));
  reg.define('float::round', 1, safe((x) => {
    const v = num(x);
    if (!Number.isFinite(v)) return v;
    return v < 0 ? -Math.round(-v) : Math.round(v); // halves away from zero
  }));
  // The same answer as C's rint in the default rounding mode: a tie goes to the even neighbour.
  reg.define('float::round_half_even', 1, safe((x) => {
    const v = num(x);
    if (!Number.isFinite(v)) return v;
    const f = Math.floor(v);
    const d = v - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }));
  reg.define('float::fract', 1, safe((x) => {
    const v = num(x);
    return v - Math.trunc(v);
  }));
  reg.define('float::sqrt', 1, safe((x) => Math.sqrt(num(x))));

  // ---- interpolation ----
  reg.define('float::lerp', 3, safe((a, b, t) => {
    const x = num(a, 'a'), y = num(b, 'b'), u = num(t, 't');
    return x + (y - x) * u;
  }));
  reg.define('float::clamp', 3, safe((x, lo, hi) => {
    const v = num(x), l = num(lo, 'low'), h = num(hi, 'high');
    if (l > h) return NaN; // reversed bounds have no answer; NaN says so instead of trapping
    return v < l ? l : v > h ? h : v;
  }));
}

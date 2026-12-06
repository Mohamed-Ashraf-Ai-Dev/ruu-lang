// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// float: the IEEE-754 float64 surface.
//
// `math::` is the exact side of the number library: integers, decimals, and the few float
// helpers that check their input (abs_float, pow_float and sqrt_float stop the program on a
// non-finite argument). This module is the other side: every function here is total and
// follows IEEE-754, so a NaN in gives a NaN out, ln(0) is -Infinity, and asin(2) is NaN.
// Nothing traps; ask math::is_nan_float or float::is_finite when the input can be outside
// the domain.
//
// The results are the host libm's, which is what the native and wasm backends call. pow is
// the one place where C99 and the JavaScript engine disagree (pow(1, NaN) is 1 in C99 and
// NaN in Math.pow), so that case is written out here and in the native runtime, which keeps
// the backends equal. sin, cos, tan, exp, log and pow may differ from another host's libm in
// the last bit; that is the host's accuracy, not a difference between backends.

import { BadArg, safe } from './values.js';

const num = (v, what = 'value') => {
  if (typeof v !== 'number') throw new BadArg('std::bad_arg', `${what} must be a float64`);
  return v;
};

// C99 pow, so the native and JavaScript answers are the same value.
function cpow(x, y) {
  if (y === 0) return 1; // pow(x, +-0) is 1 for every x, NaN included
  if (x === 1) return 1; // pow(1, y) is 1 for every y, NaN included
  if (x === -1 && !Number.isFinite(y)) return 1; // pow(-1, +-Infinity) is 1
  return Math.pow(x, y);
}

// round half away from zero, which is C's round and not JavaScript's Math.round.
const roundHalfAway = (x) => {
  if (!Number.isFinite(x)) return x;
  return x < 0 ? -Math.round(-x) : Math.round(x);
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

  // ---- rounding ----
  reg.define('float::abs', 1, safe((x) => Math.abs(num(x))));
  reg.define('float::floor', 1, safe((x) => Math.floor(num(x))));
  reg.define('float::ceil', 1, safe((x) => Math.ceil(num(x))));
  reg.define('float::trunc', 1, safe((x) => Math.trunc(num(x))));
  reg.define('float::round', 1, safe((x) => roundHalfAway(num(x))));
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

  // ---- powers and roots ----
  reg.define('float::sqrt', 1, safe((x) => Math.sqrt(num(x))));
  reg.define('float::cbrt', 1, safe((x) => Math.cbrt(num(x))));
  reg.define('float::hypot', 2, safe((a, b) => Math.hypot(num(a), num(b))));
  reg.define('float::pow', 2, safe((a, b) => cpow(num(a), num(b))));

  // ---- trigonometry ----
  reg.define('float::sin', 1, safe((x) => Math.sin(num(x))));
  reg.define('float::cos', 1, safe((x) => Math.cos(num(x))));
  reg.define('float::tan', 1, safe((x) => Math.tan(num(x))));
  reg.define('float::asin', 1, safe((x) => Math.asin(num(x))));
  reg.define('float::acos', 1, safe((x) => Math.acos(num(x))));
  reg.define('float::atan', 1, safe((x) => Math.atan(num(x))));
  reg.define('float::atan2', 2, safe((y, x) => Math.atan2(num(y), num(x))));
  reg.define('float::deg_to_rad', 1, safe((d) => num(d) * (Math.PI / 180)));
  reg.define('float::rad_to_deg', 1, safe((r) => num(r) * (180 / Math.PI)));

  // ---- exponentials ----
  reg.define('float::exp', 1, safe((x) => Math.exp(num(x))));
  reg.define('float::exp2', 1, safe((x) => cpow(2, num(x))));
  reg.define('float::ln', 1, safe((x) => Math.log(num(x))));
  reg.define('float::log2', 1, safe((x) => Math.log2(num(x))));
  reg.define('float::log10', 1, safe((x) => Math.log10(num(x))));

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

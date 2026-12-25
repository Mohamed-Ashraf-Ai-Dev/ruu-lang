// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Shared helpers for the Ruu standard library.
//
// Runtime value shapes are the ones the interpreter uses (see
// compiler/interpreter/interpreter.js): int = BigInt, float = number,
// bool = boolean, string = string, none = null, unit = undefined,
// bytes = Uint8Array, decimal/money = {d:true,u,s,m}, Vec<T> = {$vec:[...]},
// struct = {$s:Name,f:{...}}, enum = {$e:Name,tag:Variant,vals:[...]},
// tuple = {$t:[...]}, secret = {$secret:Uint8Array}.
//
// Every fallible function returns a Result value instead of throwing:
//   Ok  = {$e:'Result', tag:'Ok',  vals:[value]}
//   Err = {$e:'Result', tag:'Err', vals:[{$s:'StdError', f:{code, message}}]}
// `safe()` turns an expected BadArg into Err, and any other JavaScript error
// into Err('std::internal') so a bug in the library can never escape as a raw
// host exception. Tests check the exact code for known bad inputs, so an
// internal error is visible instead of silent.

// ---------------------------------------------------------------- results

export const ok = (value) => ({ $e: 'Result', tag: 'Ok', vals: [value] });
export const err = (code, message) => ({
  $e: 'Result',
  tag: 'Err',
  vals: [{ $s: 'StdError', f: { code: String(code), message: String(message) } }],
});
export const isOk = (r) => !!r && typeof r === 'object' && r.$e === 'Result' && r.tag === 'Ok';
export const isErr = (r) => !!r && typeof r === 'object' && r.$e === 'Result' && r.tag === 'Err';
export const okValue = (r) => r.vals[0];
export const errValue = (r) => r.vals[0];
export const unwrapOr = (r, fallback) => (isOk(r) ? r.vals[0] : fallback);

export class BadArg extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// THE RULE, IN ONE SENTENCE, AND THE ONE PLACE THE INTERPRETER'S DOORS READ IT FROM.
// A `string` is UTF-8 text and holds no U+0000; `bytes` is the type that can hold one. Every
// conversion from bytes to a string refuses a NUL with the code `std::nul_in_string`, naming the
// door and the way to keep the bytes. The sentence is duplicated in compiler/backend/runtime.js
// (copied verbatim into js artifacts) and in compiler/backend/llvm.js (interpolated into the C
// runtime), and tests/nul_boundary_set.test.js asserts the three copies are byte-identical.
export const NUL_IN_STRING = 'a string is UTF-8 text and holds no U+0000; bytes is the type that can hold one';
export function nulRefusal(door, remedy) {
  throw new BadArg('std::nul_in_string', `${door}: ${NUL_IN_STRING} - ${remedy}`);
}

// Wraps an implementation so that bad input becomes an Err value.
export function safe(fn) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (e) {
      if (e instanceof BadArg) return err(e.code, e.message);
      if (e instanceof RangeError) return err('std::range', e.message);
      return err('std::internal', e && e.message ? e.message : String(e));
    }
  };
}

// ---------------------------------------------------------------- predicates

export const isInt = (v) => typeof v === 'bigint';
export const isFloat = (v) => typeof v === 'number';
export const isBool = (v) => typeof v === 'boolean';
export const isStr = (v) => typeof v === 'string';
export const isBytes = (v) => v instanceof Uint8Array;
export const isNone = (v) => v === null || v === undefined;
export const isDec = (v) => v !== null && typeof v === 'object' && v.d === true;
export const isVec = (v) => v !== null && typeof v === 'object' && Array.isArray(v.$vec);

// A Vec<T> value, or a plain array (accepted so library code can be reused).
export function vecItems(v, code = 'std::bad_arg', what = 'value') {
  if (isVec(v)) return v.$vec;
  if (Array.isArray(v)) return v;
  throw new BadArg(code, `${what} must be a Vec or array`);
}

export const vec = (items) => ({ $vec: items });

// ---------------------------------------------------------------- numbers

export const I64_MIN = -(1n << 63n);
export const I64_MAX = (1n << 63n) - 1n;
export const U64_MAX = (1n << 64n) - 1n;

export function int64(v, code = 'std::bad_arg', what = 'value') {
  if (typeof v !== 'bigint') throw new BadArg(code, `${what} must be an integer`);
  if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', `${what} does not fit in int64`);
  return v;
}

export function u64(v, code = 'std::bad_arg', what = 'value') {
  if (typeof v !== 'bigint') throw new BadArg(code, `${what} must be an integer`);
  if (v < 0n || v > U64_MAX) throw new BadArg('std::range', `${what} must be in 0..2^64-1`);
  return v;
}

// Index arguments arrive as unsigned ints; anything else is a caller mistake.
export function index(v, what = 'index') {
  if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `${what} must be an integer`);
  if (v < 0n) throw new BadArg('std::out_of_range', `${what} must not be negative`);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadArg('std::out_of_range', `${what} is too large`);
  return Number(v);
}

export function num(v, what = 'value') {
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  throw new BadArg('std::bad_arg', `${what} must be a finite number`);
}

// ---------------------------------------------------------------- decimals

export const pow10 = (n) => 10n ** BigInt(n);
export const dec = (u, s, m = false) => ({ d: true, u, s, m });

export function decimal(v, what = 'value') {
  if (!isDec(v)) throw new BadArg('std::bad_arg', `${what} must be a decimal`);
  if (typeof v.s !== 'number' || v.s < 0 || v.s > 38) throw new BadArg('std::bad_scale', `${what} has an invalid scale`);
  return v;
}

// Parses "123", "-0.50", "7.5" into a decimal value. No exponent, no currency
// symbol, no thousands separators: those would be a silent guess.
export function decFromText(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = text.trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) throw new BadArg('std::bad_decimal', `"${text}" is not a decimal number`);
  const neg = t.startsWith('-');
  const body = t.replace(/^[+-]/, '');
  const [i, f = ''] = body.split('.');
  if (f.length > 38) throw new BadArg('std::bad_scale', 'more than 38 fractional digits');
  const u = BigInt((i || '0') + f);
  return dec(neg ? -u : u, f.length, false);
}

export function decToText(v) {
  decimal(v);
  const neg = v.u < 0n;
  let digits = (neg ? -v.u : v.u).toString();
  if (v.s === 0) return (neg ? '-' : '') + digits;
  digits = digits.padStart(v.s + 1, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -v.s)}.${digits.slice(-v.s)}`;
}

// Brings two decimals to a common scale so their unscaled parts compare.
export function decAlign(a, b) {
  const s = Math.max(a.s, b.s);
  return [a.u * pow10(s - a.s), b.u * pow10(s - b.s), s];
}

// The rounding rule used by the interpreter's div_round and by this library.
export function roundDiv(n, d, mode) {
  if (typeof n !== 'bigint' || typeof d !== 'bigint') throw new BadArg('std::bad_arg', 'roundDiv needs integers');
  if (d === 0n) throw new BadArg('std::div_zero', 'division by zero');
  const q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = d < 0n ? -d : d;
  let bump;
  switch (mode) {
    case 'down': bump = false; break;          // toward zero
    case 'up': bump = true; break;             // away from zero
    case 'floor': bump = sign < 0n; break;     // toward -inf
    case 'ceil': bump = sign > 0n; break;      // toward +inf
    case 'half_up': bump = twice >= den; break;
    case 'half_down': bump = twice > den; break;
    case 'half_even': bump = twice > den || (twice === den && q % 2n !== 0n); break;
    default: throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
  }
  return bump ? q + sign : q;
}

// Moves a decimal to `scale` fractional digits, rounding with `mode`.
export function decRescale(v, scale, mode) {
  decimal(v);
  const s = index(scale, 'scale');
  if (s > 38) throw new BadArg('std::bad_scale', 'scale is too large (max 38)');
  const u = s >= v.s ? v.u * pow10(s - v.s) : roundDiv(v.u, pow10(v.s - s), mode);
  return dec(u, s, v.m);
}

export const ROUNDING_MODES = Object.freeze(['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even']);

// ---------------------------------------------------------------- values

export function typeName(v) {
  if (v === undefined) return 'unit';
  if (v === null) return 'none';
  if (typeof v === 'bigint') return 'int';
  if (typeof v === 'number') return 'float';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'string';
  if (v instanceof Uint8Array) return 'bytes';
  if (typeof v !== 'object') return 'unknown';
  if (v.$secret) return 'secret';
  if (v.d === true) return v.m ? 'money' : 'decimal';
  if (Array.isArray(v)) return 'array';
  if (v.$vec) return 'vec';
  if (v.$s) return `struct:${v.$s}`;
  if (v.$e) return `enum:${v.$e}`;
  if (v.$t) return 'tuple';
  if ('$r' in v) return 'reference';
  return 'unknown';
}

// Deep copy with the interpreter's rules: bytes are immutable, secrets are
// never duplicated implicitly.
export function cloneValue(v) {
  if (v?.$s === 'Map' && typeof v.$mapClone === 'function') { const m=v.$mapClone(); if(m)return m; }
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Uint8Array || v.$secret) return v;
  if (Array.isArray(v)) return v.map(cloneValue);
  if (v.$vec) return { $vec: v.$vec.map(cloneValue) };
  if (v.d || '$r' in v || v.$range) return v;
  if (v.$s) {
    const f = {};
    for (const k of Object.keys(v.f)) f[k] = cloneValue(v.f[k]);
    return { $s: v.$s, f };
  }
  if (v.$e) return { $e: v.$e, tag: v.tag, vals: v.vals.map(cloneValue) };
  if (v.$t) return { $t: v.$t.map(cloneValue) };
  return v;
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Uint8Array) return b instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);
  if (a.$secret || b.$secret) return false; // compare secrets with a constant-time function instead
  if (isDec(a) && isDec(b)) {
    const [x, y] = decAlign(a, b);
    return x === y;
  }
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a.$vec) return !!b.$vec && a.$vec.length === b.$vec.length && a.$vec.every((x, i) => deepEqual(x, b.$vec[i]));
  if (a.$s) return a.$s === b.$s && Object.keys(a.f).every((k) => deepEqual(a.f[k], b.f[k]));
  if (a.$e) return a.$e === b.$e && a.tag === b.tag && a.vals.every((x, i) => deepEqual(x, b.vals[i]));
  if (a.$t) return !!b.$t && a.$t.every((x, i) => deepEqual(x, b.$t[i]));
  return false;
}

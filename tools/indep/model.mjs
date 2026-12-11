// The independent oracle for generated Ruu programs.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The four backends are not independent of each other: they share the front end and, for the
// native targets, the same lowering. So "the interpreter agrees with js" is not evidence that
// either is right. This module computes the answer in JavaScript, from the language reference
// alone, and that answer is the third opinion. When all four backends agree with each other and
// disagree with this model, the model is not automatically wrong either: the finding says what
// the reference says and the model is corrected only with a citation.
//
// Everything here is exact: integers are BigInt, decimals are scaled BigInt, no float is used
// anywhere in the model.

// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const I64_MIN = -(2n ** 63n);
// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const I64_MAX = 2n ** 63n - 1n;
// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const U64_MAX = 2n ** 64n - 1n;

// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export function boundsFor(type) {
  switch (type) {
    case 'int8': return [-(2n ** 7n), 2n ** 7n - 1n];
    case 'int16': return [-(2n ** 15n), 2n ** 15n - 1n];
    case 'int32': return [-(2n ** 31n), 2n ** 31n - 1n];
    case 'int64': return [I64_MIN, I64_MAX];
    case 'uint8': return [0n, 2n ** 8n - 1n];
    case 'uint16': return [0n, 2n ** 16n - 1n];
    case 'uint32': return [0n, 2n ** 32n - 1n];
    case 'uint64': return [0n, U64_MAX];
    default: throw new Error(`model: no bounds for ${type}`);
  }
}

// Checked integer arithmetic. Returns the value, or throws the trap the language documents
// ("integer overflow: <n> does not fit in <type>").
// docs/REFERENCE.md section 2, the [overflow] example: an operation that leaves the range traps with
// [overflow] and the message "integer overflow: <n> does not fit in <type>".
export function checked(v, type) {
  const [lo, hi] = boundsFor(type);
  if (v < lo || v > hi) {
    const e = new Error(`integer overflow: ${v} does not fit in ${type}`);
    e.trap = 'overflow';
    throw e;
  }
  return v;
}

// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const add = (a, b, t = 'int64') => checked(a + b, t);
// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const sub = (a, b, t = 'int64') => checked(a - b, t);
// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const mul = (a, b, t = 'int64') => checked(a * b, t);
// `/` truncates toward zero and `%` takes the sign of the dividend: div_trunc(-7,2) is -3 and
// rem_trunc(-7,2) is -1 (docs/REFERENCE.md, math). Confirmed against the reference in
// tests/indep_model.test.js.
// `b == 0` traps with [divzero] before a value exists, and the message names the operator:
// "division by zero" for `/`, "remainder by zero" for `%` (docs/REFERENCE.md section 2,
// "Division and remainder by zero").
export function div(a, b) {
  if (b === 0n) { const e = new Error('division by zero'); e.trap = 'divzero'; throw e; }
  return a / b;
}
// docs/REFERENCE.md section 2, "Division and remainder by zero": `%` by zero traps with
// [divzero] and the message "remainder by zero".
export function rem(a, b) {
  if (b === 0n) { const e = new Error('remainder by zero'); e.trap = 'divzero'; throw e; }
  return a % b;
}
// docs/REFERENCE.md section 2: an integer type has a fixed range and both ends are enforced.
export const neg = (a, t = 'int64') => checked(-a, t);

// ---- decimal and money: exact base-10, a value plus a scale ----
// A decimal is {v, s}: the number is v / 10^s, exactly. `+ - *` are exact and the scale of the
// result is max(s1, s2) for `+`/`-` and s1+s2 for `*` (docs/REFERENCE.md: 19.99d * 3d is 59.97,
// 12.50 + 2.50 is 15.00). `/` is not allowed; div_round supplies scale and mode.
export const dec = (v, s) => ({ v, s });

// docs/REFERENCE.md section 2, decimal and money: `+` and `-` are exact and the result's scale is
// max(s1, s2).
export function decAdd(a, b) {
  const s = Math.max(a.s, b.s);
  return { v: a.v * 10n ** BigInt(s - a.s) + b.v * 10n ** BigInt(s - b.s), s };
}
// docs/REFERENCE.md section 2, decimal and money: `+` and `-` are exact, scale max(s1, s2).
export function decSub(a, b) {
  const s = Math.max(a.s, b.s);
  return { v: a.v * 10n ** BigInt(s - a.s) - b.v * 10n ** BigInt(s - b.s), s };
}
// docs/REFERENCE.md section 2, decimal and money: `*` is exact and the result's scale is s1+s2.
export function decMul(a, b) {
  return { v: a.v * b.v, s: a.s + b.s };
}

// docs/REFERENCE.md section 15, math: "rounding_modes() returns the seven mode names".
export const ROUNDING_MODES = ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even'];

// div_round(a, b, scale, mode): round a/b to `scale` decimal places with the named mode.
// docs/REFERENCE.md section 2, decimal and money: "The seven modes are `down` (toward zero), `up`
// (away from zero), `floor`, `ceil`, `half_up`, `half_down` and `half_even`", and the runnable block
// in that section prints what each one gives for 10.00d / 3d at scale 2. So the meanings are stated;
// the block is the fixture that measures them.
export function divRound(a, b, scale, mode) {
  if (b.v === 0n) { const e = new Error('division by zero'); e.trap = 'divzero'; throw e; }
  const num = a.v * 10n ** BigInt(b.s + scale);
  const den = b.v * 10n ** BigInt(a.s);
  const negSign = (num < 0n) !== (den < 0n);
  const A = num < 0n ? -num : num;
  const B = den < 0n ? -den : den;
  let q = A / B;
  const r = A % B;
  const twice = 2n * r;
  switch (mode) {
    case 'down': break;
    case 'up': if (r !== 0n) q += 1n; break;
    case 'floor': if (negSign && r !== 0n) q += 1n; break;
    case 'ceil': if (!negSign && r !== 0n) q += 1n; break;
    case 'half_up': if (twice >= B) q += 1n; break;
    case 'half_down': if (twice > B) q += 1n; break;
    case 'half_even': if (twice > B || (twice === B && q % 2n === 1n)) q += 1n; break;
    default: throw new Error(`model: unknown rounding mode ${mode}`);
  }
  return { v: negSign ? -q : q, s: scale };
}

// to_string of a decimal: the scale is part of the value, so trailing zeros are printed.
// docs/REFERENCE.md section 15, math: decimal_format(2.5d) is "2.5" and decimal_scale(2.50d) is 2,
// so the scale is part of the value and trailing zeros print.
export function decToString(d) {
  const negSign = d.v < 0n;
  let digits = (negSign ? -d.v : d.v).toString();
  if (d.s === 0) return (negSign ? '-' : '') + digits;
  while (digits.length <= d.s) digits = '0' + digits;
  const whole = digits.slice(0, digits.length - d.s);
  const frac = digits.slice(digits.length - d.s);
  return (negSign ? '-' : '') + whole + '.' + frac;
}

// The literal text of a decimal with the given scale, e.g. dec(1999n, 2) -> "19.99d".
// docs/REFERENCE.md section 2, decimal literals are written with a `d` suffix.
export function decLiteral(d) {
  return decToString(d) + 'd';
}

// ---- strings ----
// Only ASCII is generated, so byte length and character length agree and no shaping or
// normalization is in play. Anything the model cannot state exactly is not generated.
// docs/REFERENCE.md section 15, string: byte_len counts bytes and char_len counts code points.
export const utf8Len = (s) => BigInt(Buffer.byteLength(s, 'utf8'));

// ---- Vec<int64> ----
// docs/REFERENCE.md section 2: a run-time index is checked and traps with `[bounds]`. The CLASS is
// stated; the exact wording of the message is not, so the wording below is
// UNSPECIFIED (10 Dec 2026) and is what the model asserts rather than what a doc line backs.
export class MVec {
  constructor(items = []) { this.items = items.slice(); }
  push(x) { this.items.push(x); }
  pop() { return this.items.length ? this.items.pop() : null; }
  get(i) { return i >= 0n && i < BigInt(this.items.length) ? this.items[Number(i)] : null; }
  set(i, x) {
    if (i < 0n || i >= BigInt(this.items.length)) {
      const e = new Error(`index ${i} out of bounds for length ${this.items.length}`);
      e.trap = 'bounds';
      throw e;
    }
    this.items[Number(i)] = x;
  }
  insert(i, x) {
    if (i < 0n || i > BigInt(this.items.length)) {
      const e = new Error(`index ${i} out of bounds for length ${this.items.length}`);
      e.trap = 'bounds';
      throw e;
    }
    this.items.splice(Number(i), 0, x);
  }
  remove(i) {
    if (i < 0n || i >= BigInt(this.items.length)) {
      const e = new Error(`index ${i} out of bounds for length ${this.items.length}`);
      e.trap = 'bounds';
      throw e;
    }
    return this.items.splice(Number(i), 1)[0];
  }
  index(i) {
    if (i < 0n || i >= BigInt(this.items.length)) {
      const e = new Error(`index ${i} out of bounds for length ${this.items.length}`);
      e.trap = 'bounds';
      throw e;
    }
    return this.items[Number(i)];
  }
  get len() { return BigInt(this.items.length); }
  get isEmpty() { return this.items.length === 0; }
}

// UNSPECIFIED (10 Dec 2026): docs/REFERENCE.md does not state this; the model asserts it and no doc line backs it.
export const toStr = (v) => (typeof v === 'bigint' ? v.toString() : String(v));
// UNSPECIFIED (10 Dec 2026): docs/REFERENCE.md does not state this; the model asserts it and no doc line backs it.
export const vecToString = (v) => '[' + v.items.map(toStr).join(', ') + ']';

// ---- contracts ----
// A failed clause traps with [contract], and the position is the clause itself, not the statement
// that caused it (docs/REFERENCE.md section 11). An invariant traps at the literal or the write
// that broke it, not at the declaration (section 5). `assert cond, "message"` and `verify cond`
// trap the same way and carry their own text (section 11).
export const contractMessages = {
  invariant: (type) => `invariant of '${type}' violated`,
  precondition: (fn) => `precondition failed in '${fn}'`,
  postcondition: (fn) => `postcondition failed in '${fn}'`,
  assertion: (message) => `assert failed: ${message}`,
  verification: () => 'verify failed: condition is false',
};

// ---- floats ----
// `to_string` of a float prints the shortest round-tripping decimal, with ".0" on an integral
// value and "0.0" for both zeros. Confirmed against the reference for 1.0, 0.5, -2.25, 100.0,
// 1e21, 1e-7, 1/3, 123456789.0, 0.0 and -0.0 in tests/indep_model.test.js.
// docs/REFERENCE.md section 15, string: `parse_float("-0")` is negative zero, which "prints as `0.0`
// like every other float zero". The zero case is stated; the shortest-round-trip form for every other
// value is UNSPECIFIED (10 Dec 2026), checked against the reference's own output rather than a rule.
export function floatToString(x) {
  if (x === 0) return '0.0';
  if (Number.isInteger(x) && Math.abs(x) < 1e21) return x.toFixed(1);
  return String(x);
}

// ---- bytes ----
// docs/REFERENCE.md section 15, binary: hex_encode is lowercase hexadecimal of the bytes.
export const hex = (s) => Buffer.from(s, 'utf8').toString('hex');

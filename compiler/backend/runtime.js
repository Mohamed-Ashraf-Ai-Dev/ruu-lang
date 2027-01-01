// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Runtime for programs compiled by the `js` backend.
//
// The emitted program imports this module, so the values a compiled program manipulates
// have the same shape the interpreter uses: int = BigInt, float = number, bool, string,
// none = null, unit = undefined, decimal = {d, u, s, m}, struct = {$s, f}, enum = {$e,
// tag, vals}, tuple = {$t}, reference = {$r: {get, set}, $t}.
//
// This file is copied verbatim into the build output as ruu-runtime.mjs, so it imports only
// what node itself provides - crypto, the filesystem, paths - and nothing from the compiler. The
// two compiler imports below are the exception: the js backend replaces each of them with the
// definition it names when it copies the file, so the artifact imports neither.

// The emitted program is an ES module, where `require` is not defined. Node's own modules are
// reached through createRequire, which works the same whether this file is loaded as a module
// or copied into a build output. It is taken from process.getBuiltinModule at run time, not
// through a static `import ... from 'node:module'`: a page built with --target=html loads this
// same file as a module in the browser, where a static import of a node: specifier makes the
// whole module fail to load. The browser has no process, so the fallback is a clear error for
// the node-only paths (net, stdin, os signals, child processes) instead of a module failure.
const nodeRequire = (() => {
  const p = globalThis.process;
  if (!p || typeof p.getBuiltinModule !== 'function') {
    return (id) => { throw new Error(`${id} is not available here: this build runs without node`); };
  }
  return p.getBuiltinModule('node:module').createRequire(import.meta.url);
})();

// A closed pipe on stdout is normal termination, and it is the termination a native program
// gets from SIGPIPE: 128+13, silently. A closed stderr is ignored and the program carries on,
// because stderr is not the output the reader asked for. Every backend does the same.
//
// Which errors mean "the reader is gone" is decided in one place, ./pipe_gone.js, because Node
// does not report a closed reader with one errno. This file is copied into a build output, where
// that module is not there to import, so the js backend writes the definition in over the import
// line below, the same way it inlines VALUE_ONLY.
import { pipeGone } from './pipe_gone.js';
if (typeof process !== 'undefined' && process.versions?.node) {
  const pipeError = (fd) => (error) => { if(pipeGone(error)){ if(fd===1)process.exit(141); return; } throw error; };
  process.stdout.on('error',pipeError(1));process.stderr.on('error',pipeError(2));
}

// x ** y by the fdlibm e_pow.c algorithm, written out here so that the result does not depend on
// the JavaScript engine's own Math.pow (which differs between engine versions). The C code the
// llvm and wasm backends use (fp_pow in compiler/backend/llvm.js) is the same algorithm step for
// step; tests/pow_float.test.js compares them. No fused multiply-add anywhere.
const fdBuf = new DataView(new ArrayBuffer(8));
const fdHi = (x) => { fdBuf.setFloat64(0, x); return fdBuf.getInt32(0); };
const fdLo = (x) => { fdBuf.setFloat64(0, x); return fdBuf.getUint32(4); };
const fdSetHi = (x, h) => { fdBuf.setFloat64(0, x); fdBuf.setInt32(0, h | 0); return fdBuf.getFloat64(0); };
const fdSetLo = (x, l) => { fdBuf.setFloat64(0, x); fdBuf.setUint32(4, l >>> 0); return fdBuf.getFloat64(0); };
// z * 2^n for a z in [0.5, 2): the fdlibm scalbn, one rounding when the result is subnormal.
function fdScalbn(z, n) {
  let hx = fdHi(z);
  let k = (hx & 0x7ff00000) >> 20;
  k += n;
  if (k > 0x7fe) return Infinity * (hx < 0 ? -1 : 1);
  if (k > 0) return fdSetHi(z, (hx & 0x800fffff) | (k << 20));
  if (k <= -54) return 1.0e-300 * 1.0e-300 * (hx < 0 ? -1 : 1);
  k += 54;
  return fdSetHi(z, (hx & 0x800fffff) | (k << 20)) * 5.55111512312578270212e-17;
}
function fdPow(x, y) {
  const bp = [1.0, 1.5], dpH = [0.0, 5.84962487220764160156e-01], dpL = [0.0, 1.35003920212974897128e-08];
  const zero = 0.0, one = 1.0, two = 2.0, two53 = 9007199254740992.0, huge = 1.0e300, tiny = 1.0e-300;
  const L1 = 5.99999999999994648725e-01, L2 = 4.28571428578550184252e-01, L3 = 3.33333329818377432918e-01,
    L4 = 2.72728123808534006489e-01, L5 = 2.30660745775561754067e-01, L6 = 2.06975017800338417784e-01,
    P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05,
    P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08,
    lg2 = 6.93147180559945286227e-01, lg2H = 6.93147182464599609375e-01, lg2L = -1.90465429995776804525e-09,
    ovt = 8.0085662595372944372e-17, cp = 9.61796693925975554329e-01, cpH = 9.61796700954437255859e-01,
    cpL = -7.02846165095275826516e-09, ivln2 = 1.44269504088896338700e+00, ivln2H = 1.44269502162933349609e+00,
    ivln2L = 1.92596299112661746887e-08;
  let z, ax, zH, zL, pH, pL, y1, t1, t2, r, s, t, u, v, w;
  let i, j, k, yisint, n;
  const hx = fdHi(x), lx = fdLo(x), hy = fdHi(y), ly = fdLo(y);
  let ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;
  if ((iy | ly) === 0) return one;
  if (ix > 0x7ff00000 || (ix === 0x7ff00000 && lx !== 0) || iy > 0x7ff00000 || (iy === 0x7ff00000 && ly !== 0)) return x + y;
  yisint = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) yisint = 2;
    else if (iy >= 0x3ff00000) {
      k = (iy >> 20) - 0x3ff;
      if (k > 20) { j = ly >>> (52 - k); if (((j << (52 - k)) >>> 0) === ly) yisint = 2 - (j & 1); }
      else if (ly === 0) { j = iy >> (20 - k); if ((j << (20 - k)) === iy) yisint = 2 - (j & 1); }
    }
  }
  if (ly === 0) {
    if (iy === 0x7ff00000) {
      if (((ix - 0x3ff00000) | lx) === 0) return y - y;
      else if (ix >= 0x3ff00000) return hy >= 0 ? y : zero;
      else return hy < 0 ? -y : zero;
    }
    if (iy === 0x3ff00000) { if (hy < 0) return one / x; else return x; }
    if (hy === 0x40000000) return x * x;
    if (hy === 0x3fe00000) { if (hx >= 0) return Math.sqrt(x); }
  }
  ax = Math.abs(x);
  if (lx === 0) {
    if (ix === 0x7ff00000 || ix === 0 || ix === 0x3ff00000) {
      z = ax;
      if (hy < 0) z = one / z;
      if (hx < 0) {
        if (((ix - 0x3ff00000) | yisint) === 0) z = (z - z) / (z - z);
        else if (yisint === 1) z = -z;
      }
      return z;
    }
  }
  n = ((hx >>> 31) - 1) | 0;
  if ((n | yisint) === 0) return (x - x) / (x - x);
  s = one;
  if ((n | (yisint - 1)) === 0) s = -one;
  if (iy > 0x41e00000) {
    if (iy > 0x43f00000) {
      if (ix <= 0x3fefffff) return hy < 0 ? huge * huge : tiny * tiny;
      if (ix >= 0x3ff00000) return hy > 0 ? huge * huge : tiny * tiny;
    }
    if (ix < 0x3fefffff) return hy < 0 ? s * huge * huge : s * tiny * tiny;
    if (ix > 0x3ff00000) return hy > 0 ? s * huge * huge : s * tiny * tiny;
    t = ax - one;
    w = (t * t) * (0.5 - t * (0.3333333333333333333333 - t * 0.25));
    u = ivln2H * t;
    v = t * ivln2L - w * ivln2;
    t1 = u + v;
    t1 = fdSetLo(t1, 0);
    t2 = v - (t1 - u);
  } else {
    let ss, s2, sH, sL, tH, tL;
    n = 0;
    if (ix < 0x00100000) { ax *= two53; n -= 53; ix = fdHi(ax); }
    n += (ix >> 20) - 0x3ff;
    j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    if (j <= 0x3988E) k = 0;
    else if (j < 0xBB67A) k = 1;
    else { k = 0; n += 1; ix -= 0x00100000; }
    ax = fdSetHi(ax, ix);
    u = ax - bp[k];
    v = one / (ax + bp[k]);
    ss = u * v;
    sH = fdSetLo(ss, 0);
    tH = fdSetHi(zero, ((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18));
    tL = ax - (tH - bp[k]);
    sL = v * ((u - sH * tH) - sH * tL);
    s2 = ss * ss;
    r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r += sL * (sH + ss);
    s2 = sH * sH;
    tH = 3.0 + s2 + r;
    tH = fdSetLo(tH, 0);
    tL = r - ((tH - 3.0) - s2);
    u = sH * tH;
    v = sL * tH + tL * ss;
    pH = u + v;
    pH = fdSetLo(pH, 0);
    pL = v - (pH - u);
    zH = cpH * pH;
    zL = cpL * pH + pL * cp + dpL[k];
    t = n;
    t1 = ((zH + zL) + dpH[k]) + t;
    t1 = fdSetLo(t1, 0);
    t2 = zL - (((t1 - t) - dpH[k]) - zH);
  }
  y1 = fdSetLo(y, 0);
  pL = (y - y1) * t1 + y * t2;
  pH = y1 * t1;
  z = pL + pH;
  j = fdHi(z);
  i = fdLo(z) | 0;
  if (j >= 0x40900000) {
    if (((j - 0x40900000) | i) !== 0) return s * huge * huge;
    else if (pL + ovt > z - pH) return s * huge * huge;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    if (((j - 0xc090cc00) | i) !== 0) return s * tiny * tiny;
    else if (pL <= z - pH) return s * tiny * tiny;
  }
  i = j & 0x7fffffff;
  k = (i >> 20) - 0x3ff;
  n = 0;
  if (i > 0x3fe00000) {
    n = j + (0x00100000 >> (k + 1));
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    t = fdSetHi(zero, n & ~(0x000fffff >> k));
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    pH -= t;
  }
  t = pL + pH;
  t = fdSetLo(t, 0);
  u = t * lg2H;
  v = (pL - (t - pH)) * lg2 + t * lg2L;
  z = u + v;
  w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  r = (z * t1) / (t1 - two) - (w + z * w);
  z = one - (r - z);
  j = fdHi(z);
  j += n << 20;
  if ((j >> 20) <= 0) z = fdScalbn(z, n);
  else z = fdSetHi(z, fdHi(z) + (n << 20));
  return s * z;
}

// A STRING HANDED TO A `[uint8]` WINDOW. This backend holds a string as a JS string, so a byte window
// needs its bytes: the conversion happens ONCE at the call site, never per index, and a value that is
// already bytes comes back unchanged.
export const toBytes = (v) => (v instanceof Uint8Array ? v : utf8Encoder.encode(String(v)));

export class RuuTrap extends Error {
  constructor(kind, message, where) {
    super(message);
    this.name = 'RuuTrap';
    this.kind = kind;
    this.where = where ?? null;
  }
}

export const trap = (kind, message, where) => { throw new RuuTrap(kind, message, where); };

// The call-depth counter and the last call site, kept in an object so generated code can
// touch them with a plain property read and write instead of a call on every frame.
// enterCall and leaveCall stay, and use the same counter, so a closure frame and a function
// frame count against the same 10000.
export const calls = { depth: 0, last: null };
export function enterCall(where) {
  if (calls.depth >= 10000) trap('stack', 'call depth limit exceeded', where);
  calls.depth++;
  calls.last = where;
}
export function leaveCall() { calls.depth--; }
export function stackTrap(where) { trap('stack', 'call depth limit exceeded', where); }

// ---- integers ----

export function bitsOf(tyName) {
  return Number(String(tyName).replace(/\D/g, ''));
}

export function isSigned(tyName) {
  return !String(tyName).startsWith('u');
}

const intBounds = new Map();
function boundsOf(name) {
  let range = intBounds.get(name);
  if (!range) {
    const bits = bitsOf(name);
    if (!bits) return null;
    range = isSigned(name) ? [-(1n << BigInt(bits - 1)), (1n << BigInt(bits - 1)) - 1n] : [0n, (1n << BigInt(bits)) - 1n];
    intBounds.set(name, range);
  }
  return range;
}
// A result that does not fit the type is a trap, never a wrap.
export function fit(v, tyName, where) {
  const range = boundsOf(tyName);
  if (!range) return v;
  const [min, max] = range;
  if (v < min || v > max) trap('overflow', `integer overflow: ${v} does not fit in ${tyName}`, where);
  return v;
}

// Small-integer (32 bits and under) arithmetic on plain Numbers, used by the js backend for
// locals it keeps as Numbers. Same traps and same messages as intOp: a product that left the
// exactly representable range is recomputed with BigInt so the message digits are exact.
export function ckN(v, lo, hi, tyName, where) {
  if (v < lo || v > hi) trap('overflow', `integer overflow: ${v} does not fit in ${tyName}`, where);
  return v;
}
export function mulN(a, b, lo, hi, tyName, where) {
  const v = a * b;
  if (v < lo || v > hi) trap('overflow', `integer overflow: ${BigInt(a) * BigInt(b)} does not fit in ${tyName}`, where);
  return v + 0;
}
export function divN(a, b, lo, hi, tyName, where) {
  if (b === 0) trap('divzero', 'division by zero', where);
  const v = Math.trunc(a / b);
  if (v < lo || v > hi) trap('overflow', `integer overflow: ${v} does not fit in ${tyName}`, where);
  return v + 0;
}
export function remN(a, b, where) {
  if (b === 0) trap('divzero', 'remainder by zero', where);
  return (a % b) + 0;
}
export function shiftCheckN(b, bits, tyName, where) {
  if (b < 0 || b >= bits) trap('overflow', `shift by ${b} is out of range for ${tyName}`, where);
  return b;
}
export function negN(a, lo, hi, tyName, where) {
  const v = -a;
  if (v < lo || v > hi) trap('overflow', `integer overflow: ${v} does not fit in ${tyName}`, where);
  return v + 0;
}

// BigInt specializations of intOp for + - * / %: the bounds arrive as literals, so there is no
// type-name dispatch or bounds lookup. Values stay BigInt and every failure goes through the same
// fit/trap calls, so messages are identical to intOp.
export function addB(a, b, lo, hi, t, w) { const v = a + b; if (v < lo || v > hi) fit(v, t, w); return v; }
export function subB(a, b, lo, hi, t, w) { const v = a - b; if (v < lo || v > hi) fit(v, t, w); return v; }
export function mulB(a, b, lo, hi, t, w) { const v = a * b; if (v < lo || v > hi) fit(v, t, w); return v; }
export function divB(a, b, lo, hi, t, w) { if (b === 0n) trap('divzero', 'division by zero', w); const v = a / b; if (v < lo || v > hi) fit(v, t, w); return v; }
export function remB(a, b, w) { if (b === 0n) trap('divzero', 'remainder by zero', w); return a % b; }

export function intOp(op, a, b, tyName, where) {
  switch (op) {
    case '+': return fit(a + b, tyName, where);
    case '-': return fit(a - b, tyName, where);
    case '*': return fit(a * b, tyName, where);
    case '/':
      if (b === 0n) trap('divzero', 'division by zero', where);
      return fit(a / b, tyName, where);
    case '%':
      if (b === 0n) trap('divzero', 'remainder by zero', where);
      return a % b;
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
    case '<<': case '>>': {
      const bits = BigInt(bitsOf(tyName));
      if (b < 0n || b >= bits) trap('overflow', `shift by ${b} is out of range for ${tyName}`, where);
      if (op === '>>') return a >> b;
      const width = bitsOf(tyName);
      return isSigned(tyName) ? BigInt.asIntN(width, a << b) : BigInt.asUintN(width, a << b);
    }
  }
  trap('internal', `bad integer operator ${op}`, where);
}

// ---- decimals ----

export const isDec = (v) => v !== null && typeof v === 'object' && v.d === true;
export const mkDec = (u, s, m) => ({ d: true, u, s, m });
export const pow10 = (n) => 10n ** BigInt(n);

export function parseDec(text, money) {
  const neg = text.startsWith('-');
  const body = neg ? text.slice(1) : text;
  const [i, f = ''] = body.split('.');
  return mkDec((neg ? -1n : 1n) * BigInt(i + f), f.length, money);
}

export function alignDec(a, b) {
  const s = Math.max(a.s, b.s);
  return [a.u * pow10(s - a.s), b.u * pow10(s - b.s), s];
}

export function fmtDec(v) {
  const neg = v.u < 0n;
  let digits = (neg ? -v.u : v.u).toString();
  if (v.s === 0) return (neg ? '-' : '') + digits;
  digits = digits.padStart(v.s + 1, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -v.s)}.${digits.slice(-v.s)}`;
}

export function roundDiv(n, d, mode, where) {
  let q = n / d;
  const r = n % d;
  if (r === 0n) return q;
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = d < 0n ? -d : d;
  let bump;
  switch (mode) {
    case 'down': bump = false; break;
    case 'up': bump = true; break;
    case 'floor': bump = sign < 0n; break;
    case 'ceil': bump = sign > 0n; break;
    case 'half_up': bump = twice >= den; break;
    case 'half_down': bump = twice > den; break;
    case 'half_even': bump = twice > den || (twice === den && q % 2n !== 0n); break;
    default: trap('arith', `unknown rounding mode "${mode}"`, where);
  }
  return bump ? q + sign : q;
}

export function decOp(op, l, r, where) {
  const m = !!(l.m || r.m);
  if (op === '*') return mkDec(l.u * r.u, l.s + r.s, m);
  const [a, b, s] = alignDec(l, r);
  if (op === '+') return mkDec(a + b, s, m);
  if (op === '-') return mkDec(a - b, s, m);
  if (op === '/') {
    const scale = Math.max(l.s, r.s) + 6;
    const num = l.u * pow10(r.s + scale);
    const den = r.u * pow10(l.s);
    if (den === 0n) trap('divzero', 'division by zero', where);
    return mkDec(roundDiv(num, den, 'half_even', where), scale, m);
  }
  trap('internal', `bad decimal operator ${op}`, where);
}

// ---- the journal that makes `atomic` a transaction ----
//
// A write inside an atomic block records how to undo itself. If the block ends in a trap,
// the writes are undone in reverse order; if it ends any other way, including a `return`,
// they stand. A function called from the block journals nothing of its own, which is what
// the interpreter does too.
let journal = null;

export function jenter() {
  const saved = journal;
  journal = null;
  return saved;
}

export function jexit(saved) {
  journal = saved;
}

export function beginAtomic() {
  const outer = journal;
  journal = [];
  return outer;
}

export function jset(place, value) {
  if (journal) {
    const old = place.get();
    journal.push(() => place.set(old));
  }
  place.set(value);
}

// The vec natives below mutate in place, so they journal an undo step the way the
// interpreter's std/vec.js does; without it a trapped atomic block kept the mutation.
export function jrecord(undo) {
  if (journal) journal.push(undo);
}

export function commitAtomic(saved) {
  const mine = journal ?? [];
  journal = saved;
  if (journal) for (let i = 0; i < mine.length; i++) journal.push(mine[i]);
}

export function abortAtomic(saved) {
  const mine = journal ?? [];
  journal = saved;
  for (let i = mine.length - 1; i >= 0; i--) mine[i]();
}

// ---- copies ----

// Value semantics: a by-value argument or receiver is copied, exactly as the interpreter
// copies it. Bytes are immutable in Ruu and secrets are never duplicated implicitly.
export function clone(v) {
  if (v?.$s === 'Map' && typeof v.$mapClone === 'function') { const m=v.$mapClone(); if(m)return m; }
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Uint8Array || v.$secret) return v;
  if (Array.isArray(v)) return v.map(clone);
  if (v.$vec) return vec(v.$vec.map(clone));
  if (isDec(v) || isRef(v) || v.$range) return v;
  if (v.$s) {
    const f = {};
    for (const k of Object.keys(v.f)) f[k] = clone(v.f[k]);
    return struct(v.$s, f);
  }
  if (v.$e) return variant(v.$e, v.tag, v.vals.map(clone));
  if (v.$t) return tuple(v.$t.map(clone));
  return v;
}

// ---- casts ----

export function castFloatToInt(v, tyName, where) {
  if (!Number.isFinite(v)) trap('cast', `cannot convert ${v} to ${tyName}`, where);
  return fit(BigInt(Math.trunc(v)), tyName, where);
}

export function castDecToInt(v, tyName, where) {
  return fit(v.u / pow10(v.s), tyName, where);
}

export function castToFloat(v, tyName) {
  const x = typeof v === 'bigint' ? Number(v) : isDec(v) ? Number(v.u) / Number(pow10(v.s)) : v;
  return tyName === 'float32' ? Math.fround(x) : x;
}

export function castToDec(v, money) {
  return typeof v === 'bigint' ? mkDec(v, 0, money) : mkDec(v.u, v.s, money);
}

// ---- references ----

export const ref = (get, set, tag) => ({ $r: { get, set }, $t: tag ?? null });
export const isRef = (v) => v !== null && typeof v === 'object' && '$r' in v;

export function deref(v) {
  while (isRef(v)) v = v.$r.get();
  return v;
}

// The concrete type name behind a value, however many references deep it sits: the tag a
// trait object dispatches on. Structs and enums carry their own name. A primitive carries
// none, which is exactly why a primitive cannot be a trait object by value (the checker
// refuses that with E0602 instead of letting it trap here).
export function tagOf(v) {
  let x = v, tag = null;
  while (isRef(x)) { if (typeof x.$t === 'string' && !x.$t.startsWith('dyn ')) tag = x.$t; x = x.$r.get(); }
  if (x !== null && typeof x === 'object') {
    if (x.$s) return x.$s;
    if (x.$e) return x.$e;
  }
  return tag;
}

// One dynamic dispatch. The row is chosen by the receiver's own type at run time, from the
// vtable the backend emitted for the trait the static type names; a call whose static type
// is concrete never reaches this function.
export function dynCall(table, trait, method, args, where) {
  const tag = tagOf(args[0]);
  const row = tag ? table[`${trait}|${tag}`] : null;
  const fn = row ? row[method] : null;
  if (!fn) trap('internal', `no implementation of '${method}' for '${tag ?? 'this value'}'`, where ?? null);
  return fn(...args);
}

// ---- aggregates ----

export const struct = (name, fields) => ({ $s: name, f: fields });
// Result uses one runtime name, including source constructors of Result<T>.
// Its payload type stays in the checked IR, not in the std-library value ABI.
export function variant(name, tag, vals, where) {
  const runtimeName = name.startsWith('Result<') ? 'Result' : name;
  if (runtimeName === 'Result' && tag === 'Err') {
    const error = vals[0];
    if (!error || error.$s !== 'StdError' || typeof error.f?.code !== 'string' || typeof error.f?.message !== 'string') {
      trap('type', 'Result::Err payload must be StdError', where);
    }
  }
  return { $e: runtimeName, tag, vals };
}
export function readField(value, name, where) {
  if (!value || !value.f || !Object.hasOwn(value.f, name)) {
    trap('type', `cannot read field '${name}' from this value`, where);
  }
  return value.f[name];
}
export const tuple = (vals) => ({ $t: vals });
export const vec = (items) => ({ $vec: items });

// A struct's invariants are checked where the interpreter checks them: after a struct is
// built and after a field of one is assigned.
export function checkInvariants(v, check, where) {
  if (check(v) !== true) trap('contract', `invariant of '${v.$s}' violated`, where ?? null);
  return v;
}

// ---- equality ----

export function deepEq(a, b) {
  if (isDec(a) || isDec(b)) {
    if (!(isDec(a) && isDec(b))) return false;
    const [x, y] = alignDec(a, b);
    return x === y;
  }
  if (a === null || b === null) return a === b;
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  // Bytes compare by content: `crypto::from_hex(to_hex(b)) == b` is true.
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array && b instanceof Uint8Array) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  if (a.$vec) return !!b.$vec && a.$vec.length === b.$vec.length && a.$vec.every((x, i) => deepEq(x, b.$vec[i]));
  if (a.$s) return a.$s === b.$s && Object.keys(a.f).every((k) => deepEq(a.f[k], b.f[k]));
  if (a.$e) return a.$e === b.$e && a.tag === b.tag && a.vals.every((x, i) => deepEq(x, b.vals[i]));
  if (a.$t) return a.$t.every((x, i) => deepEq(x, b.$t[i]));
  return false;
}

// ---- printing ----

export function show(v) {
  if (v === null) return 'none';
  if (v === undefined) return '()';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(1) : String(v);
  if (typeof v !== 'object') return String(v);
  if (v instanceof Uint8Array) return Array.from(v, (x) => x.toString(16).padStart(2, '0')).join('');
  if (v.$secret) return '<secret>';
  if (isDec(v)) return fmtDec(v);
  if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
  if (v.$vec) return `[${v.$vec.map(show).join(', ')}]`;
  if (v.$s) return `${v.$s} { ${Object.entries(v.f).map(([k, x]) => `${k}: ${show(x)}`).join(', ')} }`;
  if (v.$e) return v.vals.length ? `${v.$e}::${v.tag}(${v.vals.map(show).join(', ')})` : `${v.$e}::${v.tag}`;
  if (v.$t) return `(${v.$t.map(show).join(', ')})`;
  return '<value>';
}

// ---- builtins ----

// The emitted program installs its own output sink here; the default matches the
// interpreter's, which writes one line per call.
export const io = { out: (s) => (globalThis.ruuHost ? globalThis.ruuHost.out(s + '\n') : console.log(s)) };

export function print(v) {
  io.out(show(v));
  return undefined;
}

export const to_string = (v) => show(v);

// A string's length in characters, not in UTF-16 units. Most strings have no surrogate at
// all, and then the two counts agree and the answer is the built-in length; a string that
// does carry a surrogate is counted by hand. Never builds the array that [...x] would.
const SURROGATE = /[\uD800-\uDFFF]/;
function codePointLength(x) {
  let n = 0;
  for (let i = 0; i < x.length; i++) {
    const c = x.charCodeAt(i);
    // A high surrogate followed by a low one is one character; a lone surrogate is one too.
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < x.length) {
      const d = x.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}
export function len(v) {
  const x = deref(v);
  if (typeof x === 'string') return BigInt(SURROGATE.test(x) ? codePointLength(x) : x.length);
  if (x && x.$vec) return BigInt(x.$vec.length);
  return BigInt(x.length);
}

export function div_round(a, b, scale, mode, where) {
  const s = Number(scale);
  if (s > 38) trap('arith', `scale ${s} is too large (max 38)`, where);
  if (b.u === 0n) trap('divzero', 'division by zero', where);
  return mkDec(roundDiv(a.u * pow10(b.s + s), b.u * pow10(a.s), mode, where), s, a.m && !b.m);
}

// ---- vectors ----

export const vec_new = () => vec([]);
export const vec_from = (arr) => vec(arr.slice());
export const vec_len = (self) => BigInt(deref(self).$vec.length);
export const vec_is_empty = (self) => deref(self).$vec.length === 0;

// A read through an index is bounds checked, like the interpreter's, so an out-of-range
// index is an error rather than `none` or `undefined`.
export function indexGet(target, i, where) {
  const arr = target && target.$vec ? target.$vec : target;
  // A BYTES WINDOW: a Uint8Array, whose elements are numbers where every Ruu integer is a BigInt.
  if (arr instanceof Uint8Array) {
    if (i < 0n || i >= BigInt(arr.length)) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
    return BigInt(arr[Number(i)]);
  }
  if (!Array.isArray(arr)) trap('internal', 'indexing a value that is not a vector or array', where);
  if (i < 0n || i >= BigInt(arr.length)) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
  return arr[Number(i)];
}

// A write through an index is bounds checked for the same reason: without the check a bad
// index would silently grow a Vec or a fixed array where the interpreter and the other
// backends trap.
export function indexSet(target, i, value, where) {
  const arr = target && target.$vec ? target.$vec : target;
  if (arr instanceof Uint8Array) {
    if (i < 0n || i >= BigInt(arr.length)) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
    arr[Number(i)] = Number(value);
    return;
  }
  if (!Array.isArray(arr)) trap('internal', 'indexing a value that is not a vector or array', where);
  if (i < 0n || i >= BigInt(arr.length)) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
  arr[Number(i)] = value;
}

// indexGet/indexSet for an index the js backend already holds as a Number (a small-int local):
// no BigInt allocation. The message digits are the same: a small integer prints identically.
export function indexGetN(target, i, where) {
  const arr = target && target.$vec ? target.$vec : target;
  if (!Array.isArray(arr)) trap('internal', 'indexing a value that is not a vector or array', where);
  if (i < 0 || i >= arr.length) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
  return arr[i];
}
export function indexSetN(target, i, value, where) {
  const arr = target && target.$vec ? target.$vec : target;
  if (!Array.isArray(arr)) trap('internal', 'indexing a value that is not a vector or array', where);
  if (i < 0 || i >= arr.length) trap('bounds', `index ${i} out of bounds for length ${arr.length}`, where);
  arr[i] = value;
}

export function vec_get(self, i) {
  const a = deref(self).$vec;
  return i >= 0n && i < BigInt(a.length) ? a[Number(i)] : null;
}

export function vec_push(self, x) {
  const a = deref(self).$vec;
  a.push(x);
  jrecord(() => a.pop());
  return undefined;
}

// Pop from the back: the last element, or none when the vector is empty. Getting this
// wrong is a wrong answer rather than an error, so it is written out rather than clever.
export function vec_pop(self) {
  const a = deref(self).$vec;
  if (a.length === 0) return null;
  const x = a.pop();
  jrecord(() => a.push(x));
  return x;
}

export function vec_set(self, i, x, where) {
  const a = deref(self).$vec;
  if (i < 0n || i >= BigInt(a.length)) trap('bounds', `index ${i} out of bounds for length ${a.length}`, where ?? null);
  const k = Number(i), old = a[k];
  a[k] = x;
  jrecord(() => { a[k] = old; });
  return undefined;
}

export function vec_insert(self, i, x, where) {
  const a = deref(self).$vec;
  if (i < 0n || i > BigInt(a.length)) trap('bounds', `index ${i} out of bounds for length ${a.length}`, where ?? null);
  const k = Number(i);
  a.splice(k, 0, x);
  jrecord(() => { a.splice(k, 1); });
  return undefined;
}

export function vec_remove(self, i, where) {
  const a = deref(self).$vec;
  if (i < 0n || i >= BigInt(a.length)) trap('bounds', `index ${i} out of bounds for length ${a.length}`, where ?? null);
  const k = Number(i);
  const x = a.splice(k, 1)[0];
  jrecord(() => { a.splice(k, 0, x); });
  return x;
}

export function vec_clear(self) {
  const a = deref(self).$vec;
  const old = a.splice(0);
  jrecord(() => { for (let i = 0; i < old.length; i++) a.push(old[i]); });
  return undefined;
}

// ---- entry point ----

// Paths under the working directory print relative, like the interpreter's.
function shortPath(file) {
  const cwd = typeof process !== 'undefined' ? process.cwd() + '/' : '';
  return cwd && file.startsWith(cwd) ? file.slice(cwd.length) : file;
}

// A trap prints the shape the interpreter prints: file:line:col: runtime error ...
export class RuuExit extends Error {
  constructor(code) { super(`exit ${code}`); this.code = code; }
}

// What a program's main hands back: nothing, an exit code (`fn main() -> int32`), or a
// Result (`fn main() -> Result<()>`), where an Err prints `error: code: message` on stderr
// and exits 1.
// In a browser page the host (globalThis.ruuHost, set by the html build) takes the output
// and the exit code; under node there is no host and the process streams are used.
const setExit = (code) => { if (globalThis.ruuHost) globalThis.ruuHost.exit(code); else process.exitCode = code; };
const errLine = (text) => { if (globalThis.ruuHost) globalThis.ruuHost.err(text + '\n'); else console.error(text); };

function mainResult(v) {
  if (typeof v === 'bigint') {
    setExit(Number(v) & 255);
  } else if (v && v.$e === 'Result' && v.tag === 'Err') {
    const f = v.vals[0].f ?? v.vals[0];
    errLine(`error: ${f.code}: ${f.message}`);
    setExit(1);
  }
}

export function runMain(fn) {
  try {
    mainResult(fn());
  } catch (e) {
    // A frame fat enough to exhaust the real stack before the 10000-call limit is the same
    // failure as hitting the limit: report the same trap, never a raw RangeError.
    if (e instanceof RangeError && /call stack/i.test(e.message)) e = new RuuTrap('stack', 'call depth limit exceeded', calls.last);
    if (e instanceof RuuExit) {
      setExit(e.code);
      return;
    }
    if (e instanceof RuuTrap) {
      const at = e.where && e.where.line
        ? `${e.where.file ? `${shortPath(e.where.file)}:` : ''}${e.where.line}:${e.where.col}: `
        : '';
      errLine(`${at}runtime error [${e.kind}] ${e.message}`);
      setExit(1);
      return;
    }
    throw e;
  }
}

// ---- crypto ----
//
// The same primitives the interpreter runs, through node's crypto module, which follows the
// same standards: SHA-2, SHA-3, BLAKE2b-512, HMAC, HKDF, ChaCha20-Poly1305, AES-256-GCM and
// Ed25519. The differential tests compare digests and ciphertexts against the interpreter
// byte for byte, so a platform difference is a failing test rather than a different answer.
// Argon2id uses the BigInt reference below, including variable-output BLAKE2b.
//
// The node modules are loaded only under node. In a browser page there is no node, and the
// names below become stubs that fail with a clear error when a program calls them (fs, and
// the crypto primitives the browser build does not carry); see browserCrypto further down.
const IS_NODE = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
const unavailable = (what, why) => new Proxy({}, {
  get: (_, key) => (key === 'sep' ? '/' : () => { throw new BadArg(`${what}::unsupported`, why); }),
});
const nodeMods = IS_NODE ? await Promise.all([import('node:crypto'), import('node:fs'), import('node:path'), import('node:zlib')]) : null;
const nc = nodeMods ? nodeMods[0] : unavailable('crypto', 'this crypto primitive is not available in the browser build (sha256, hmac_sha256, hkdf_sha256, blake2b, argon2id, random_bytes and random_secret are)');
const hostCp = IS_NODE ? await import('node:child_process') : null;
const hostZlib = nodeMods ? nodeMods[3] : unavailable('zip', 'compression is not available in the browser build (node:zlib is not there); the llvm and wasm builds carry miniz and do compress');
const hostFs = nodeMods ? nodeMods[1] : unavailable('fs', 'there is no filesystem in the browser build');
const hostPath = nodeMods ? nodeMods[2] : unavailable('fs', 'there is no filesystem in the browser build');
const { readFileSync, writeFileSync, appendFileSync, existsSync, statSync, readdirSync, readlinkSync, mkdirSync, rmSync, rmdirSync, renameSync, realpathSync, lstatSync, openSync, readSync, closeSync } = hostFs;
const { resolve, join, basename, dirname, sep, isAbsolute } = hostPath;

const utf8Encoder = new TextEncoder();
// proof = MAGIC "RUU-SEAL", le32 7, "ed25519", le32 context length, context, le64 payload length,
// payload, 64-byte signature (the canonical message of crypto/verification/seal.js plus the signature).
const PROOF_PREFIX = new Uint8Array([...utf8Encoder.encode('RUU-SEAL'), 7, 0, 0, 0, ...utf8Encoder.encode('ed25519')]);
const proofMessage = (ctx, pay) => {
  const out = new Uint8Array(PROOF_PREFIX.length + 4 + ctx.length + 8 + pay.length);
  out.set(PROOF_PREFIX, 0);
  const dv = new DataView(out.buffer);
  let o = PROOF_PREFIX.length;
  dv.setUint32(o, ctx.length, true); o += 4;
  out.set(ctx, o); o += ctx.length;
  dv.setBigUint64(o, BigInt(pay.length), true); o += 8;
  out.set(pay, o);
  return out;
};
const proofParse = (b) => {
  const n = b.length, pl = PROOF_PREFIX.length;
  if (n < pl + 4 + 8 + 64) return null;
  for (let i = 0; i < pl; i++) if (b[i] !== PROOF_PREFIX[i]) return null;
  const dv = new DataView(b.buffer, b.byteOffset, n);
  const cl = dv.getUint32(pl, true);
  const ps = pl + 4 + cl + 8;
  if (ps + 64 > n) return null;
  if (dv.getBigUint64(ps - 8, true) !== BigInt(n - ps - 64)) return null;
  return { ctx: b.subarray(pl + 4, pl + 4 + cl), payload: b.subarray(ps, n - 64), msg: b.subarray(0, n - 64), sig: b.subarray(n - 64) };
};
const asBytes = (v, what) => {
  if (v instanceof Uint8Array) return v;
  trap('crypto', `${what} must be bytes`, null);
};
const secretBytes = (v, what) => {
  if (v && v.$secret instanceof Uint8Array) return v.$secret;
  trap('crypto', `${what} must be a secret`, null);
};
const mkSecret = (u8) => ({ $secret: u8 });
const PKCS8_ED25519 = IS_NODE ? Buffer.from('302e020100300506032b657004220420', 'hex') : null;
const SPKI_ED25519 = IS_NODE ? Buffer.from('302a300506032b6570032100', 'hex') : null;
const privateFromSeed = (seed) => {
  if (seed.length !== 32) trap('crypto', 'Ed25519 seed must be 32 bytes', null);
  return nc.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: 'der', type: 'pkcs8' });
};
const publicFromSeed = (seed) => nc.createPublicKey(privateFromSeed(seed));


// Strict Ed25519 pre-checks, mirroring crypto/signature/ed25519.js: both encodings canonical and
// on the curve, S below L, and neither the public key nor R of small order.
const edStrictOk = (() => {
  const P = (1n << 255n) - 19n;
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  const mod = (a) => ((a % P) + P) % P;
  const pw = (b, e) => { let r = 1n; b = mod(b); for (; e > 0n; e >>= 1n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; } return r; };
  const inv = (a) => pw(a, P - 2n);
  const D = mod(-121665n * inv(121666n));
  const SQRT_M1 = pw(2n, (P - 1n) / 4n);
  const le = (b) => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);
  const decode = (b) => {
    const n = le(b);
    const sign = n >> 255n;
    const y = n & ((1n << 255n) - 1n);
    if (y >= P) return null;
    const x2 = mod((y * y - 1n) * inv(D * y * y + 1n));
    let x;
    if (x2 === 0n) { if (sign) return null; x = 0n; } else {
      x = pw(x2, (P + 3n) / 8n);
      if (mod(x * x - x2) !== 0n) x = mod(x * SQRT_M1);
      if (mod(x * x - x2) !== 0n) return null;
      if ((x & 1n) !== sign) x = P - x;
    }
    return [x, y, 1n, mod(x * y)];
  };
  const add = (p, q) => {
    const A = mod((p[1] - p[0]) * (q[1] - q[0])), B = mod((p[1] + p[0]) * (q[1] + q[0]));
    const C = mod(p[3] * 2n * D * q[3]), Dd = mod(p[2] * 2n * q[2]);
    const E = B - A, F = Dd - C, G = Dd + C, H = B + A;
    return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
  };
  const smallOrder = (p) => { let q = p; for (let i = 0; i < 3; i++) q = add(q, q); return mod(q[0]) === 0n && mod(q[1] - q[2]) === 0n; };
  return (pk, sig) => {
    if (pk.length !== 32 || sig.length !== 64) return false;
    const A = decode(pk), R = decode(sig.subarray(0, 32));
    if (!A || !R || le(sig.subarray(32)) >= L) return false;
    return !smallOrder(A) && !smallOrder(R);
  };
})();

function sealWith(alg, key, nonce, plaintext, aad) {
  const k = secretBytes(key, 'key');
  const n = asBytes(nonce, 'nonce');
  const pt = asBytes(plaintext, 'plaintext');
  const ad = asBytes(aad, 'aad');
  if (k.length !== 32) trap('crypto', 'a key for this cipher must be 32 bytes', null);
  if (n.length !== 12) trap('crypto', 'a nonce for this cipher must be 12 bytes', null);
  const c = nc.createCipheriv(alg, Buffer.from(k), Buffer.from(n), { authTagLength: 16 });
  c.setAAD(Buffer.from(ad));
  const body = Buffer.concat([c.update(Buffer.from(pt)), c.final()]);
  return new Uint8Array(Buffer.concat([body, c.getAuthTag()]));
}

function openWith(alg, key, nonce, sealed, aad) {
  const k = secretBytes(key, 'key');
  const n = asBytes(nonce, 'nonce');
  const s = asBytes(sealed, 'sealed');
  const ad = asBytes(aad, 'aad');
  if (k.length !== 32) trap('crypto', 'a key for this cipher must be 32 bytes', null);
  if (n.length !== 12) trap('crypto', 'a nonce for this cipher must be 12 bytes', null);
  if (s.length < 16) return null;
  try {
    const d = nc.createDecipheriv(alg, Buffer.from(k), Buffer.from(n), { authTagLength: 16 });
    d.setAAD(Buffer.from(ad));
    d.setAuthTag(Buffer.from(s.subarray(s.length - 16)));
    return new Uint8Array(Buffer.concat([d.update(Buffer.from(s.subarray(0, s.length - 16))), d.final()]));
  } catch {
    // A tag that does not verify is an expected outcome of open(), which is `none`.
    return null;
  }
}

// One entry point for the emitted program: a crypto error becomes a trap that carries the
// position of the call, the way the interpreter reports it.
export function cryptoCall(name, args, where) {
  const fn = crypto[name];
  if (!fn) trap('internal', `no implementation for ${name}`, where);
  try {
    return fn(args);
  } catch (e) {
    // A trap raised inside a native has no position yet: give it the call's.
    if (e instanceof RuuTrap) { if (e.where === null) e.where = where ?? null; throw e; }
    trap('crypto', e && e.message ? e.message : String(e), where);
  }
}

export const crypto = {
  'crypto::utf8': ([s]) => utf8Encoder.encode(s),
  'crypto::to_hex': ([b]) => Array.from(asBytes(b, 'value'), (x) => x.toString(16).padStart(2, '0')).join(''),
  'crypto::from_hex': ([s]) => {
    const clean = String(s).replace(/\s+/g, '');
    if (clean.length % 2 || /[^0-9a-fA-F]/.test(clean)) trap('crypto', 'invalid hex string', null);
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(2 * i, 2 * i + 2), 16);
    return out;
  },
  'crypto::sha256': ([b]) => new Uint8Array(nc.createHash('sha256').update(asBytes(b, 'value')).digest()),
  'crypto::sha512': ([b]) => new Uint8Array(nc.createHash('sha512').update(asBytes(b, 'value')).digest()),
  'crypto::sha3_256': ([b]) => new Uint8Array(nc.createHash('sha3-256').update(asBytes(b, 'value')).digest()),
  'crypto::blake2b': ([b]) => new Uint8Array(nc.createHash('blake2b512').update(asBytes(b, 'value')).digest()),
  'crypto::hmac_sha256': ([k, m]) => new Uint8Array(nc.createHmac('sha256', secretBytes(k, 'key')).update(asBytes(m, 'message')).digest()),
  'crypto::hkdf_sha256': ([ikm, salt, info, len]) => {
    // The interpreter: a length past 255 * 32 is a trap; length 0 is empty (node refuses 0).
    if (len > 8160n) trap('crypto', 'HKDF output length out of range', null);
    const k = secretBytes(ikm, 'ikm'), sa = asBytes(salt, 'salt'), inf = asBytes(info, 'info');
    return mkSecret(Number(len) === 0 ? new Uint8Array(0) : new Uint8Array(nc.hkdfSync('sha256', k, sa, inf, Number(len))));
  },
  'crypto::argon2id': ([pw, salt, t, m, p, len]) => mkSecret(argon2Reference({ password: secretBytes(pw, 'password'), salt, t: Number(t), m: Number(m), p: Number(p), tagLength: Number(len) })),
  // The same 0..65536 cap the interpreter and the C runtime enforce (docs/STDLIB.md).
  'crypto::random_bytes': ([n]) => {
    if (typeof n !== 'bigint' || n < 0n || n > 65536n) trap('crypto', 'randomBytes: length must be 0..65536', null);
    return new Uint8Array(nc.randomBytes(Number(n)));
  },
  'crypto::random_secret': ([n]) => {
    if (typeof n !== 'bigint' || n < 0n || n > 65536n) trap('crypto', 'randomBytes: length must be 0..65536', null);
    return mkSecret(new Uint8Array(nc.randomBytes(Number(n))));
  },
  'crypto::prove': ([key, context, payload]) => {
    const ctx = utf8Encoder.encode(String(context));
    if (ctx.length === 0) trap('crypto', 'seal requires a non-empty context', null);
    const pay = asBytes(payload, 'payload');
    const msg = proofMessage(ctx, pay);
    const sig = crypto['crypto::ed25519_sign']([key, msg]);
    const out = new Uint8Array(msg.length + 64);
    out.set(msg, 0); out.set(sig, msg.length);
    return out;
  },
  'crypto::verify_proof': ([pub, context, p]) => {
    const q = proofParse(asBytes(p, 'proof'));
    const want = utf8Encoder.encode(String(context));
    if (!q || q.ctx.length !== want.length || !q.ctx.every((x, i) => x === want[i])) return null;
    return crypto['crypto::ed25519_verify']([pub, q.msg, q.sig]) ? q.payload.slice() : null;
  },
  'crypto::verified_payload': ([v]) => v.slice(),
  'crypto::proof_to_bytes': ([p]) => asBytes(p, 'proof').slice(),
  'crypto::proof_from_bytes': ([b]) => (proofParse(asBytes(b, 'bytes')) ? asBytes(b, 'bytes').slice() : null),
  'crypto::secure_id': () => nc.randomBytes(16).toString('hex'),
  'crypto::secure_id_parse': ([s]) => (/^[0-9a-f]{32}$/.test(s) ? s : null),
  'crypto::secret_from_bytes': ([b]) => mkSecret(asBytes(b, 'value').slice()),
  'crypto::secret_copy': ([s]) => mkSecret(secretBytes(s, 'value').slice()),
  'crypto::secret_eq': ([a, b]) => {
    const x = secretBytes(a, 'a');
    const y = secretBytes(b, 'b');
    return x.length === y.length && nc.timingSafeEqual(Buffer.from(x), Buffer.from(y));
  },
  'crypto::secret_len': ([s]) => BigInt(secretBytes(s, 'value').length),
  'crypto::reveal': ([s]) => secretBytes(s, 'value').slice(),
  'crypto::aead_seal': ([k, n, pt, aad]) => sealWith('chacha20-poly1305', k, n, pt, aad),
  'crypto::aead_open': ([k, n, ct, aad]) => openWith('chacha20-poly1305', k, n, ct, aad),
  'crypto::aes_gcm_seal': ([k, n, pt, aad]) => sealWith('aes-256-gcm', k, n, pt, aad),
  'crypto::aes_gcm_open': ([k, n, ct, aad]) => openWith('aes-256-gcm', k, n, ct, aad),
  'crypto::ed25519_generate': () => mkSecret(new Uint8Array(nc.randomBytes(32))),
  'crypto::ed25519_public': ([s]) => new Uint8Array(publicFromSeed(secretBytes(s, 'key')).export({ format: 'der', type: 'spki' }).subarray(-32)),
  'crypto::ed25519_sign': ([s, m]) => new Uint8Array(nc.sign(null, Buffer.from(asBytes(m, 'message')), privateFromSeed(secretBytes(s, 'key')))),
  'crypto::ed25519_verify': ([pk, m, sig]) => {
    try {
      // OpenSSL accepts small-order keys and R and non-canonical encodings. The interpreter
      // (RFC 8032, strict) refuses them, so they are refused here before OpenSSL checks the equation.
      if (!edStrictOk(asBytes(pk, 'public key'), asBytes(sig, 'signature'))) return false;
      const key = nc.createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(asBytes(pk, 'public key'))]), format: 'der', type: 'spki' });
      return nc.verify(null, Buffer.from(asBytes(m, 'message')), key, Buffer.from(asBytes(sig, 'signature')));
    } catch {
      return false;
    }
  },
};

// ---- the browser build's crypto ----
//
// Web Crypto is asynchronous and the runtime is synchronous, so the browser build carries
// small pure-JavaScript versions of the primitives that matter most: SHA-256, HMAC-SHA-256,
// HKDF-SHA-256, BLAKE2b and Argon2id (the reference code below), plus random bytes from
// crypto.getRandomValues. The rest (sha512, sha3_256, the AEADs, ed25519) refuse with
// `crypto::unsupported`. They are only installed when node is absent; under node the table
// above is untouched. The tests compare each against node's crypto.
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function sha256Pure(data) {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = data.length;
  const total = (len + 9 + 63) & ~63;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(len / 0x20000000), false);
  dv.setUint32(total - 4, (len << 3) >>> 0, false);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(off + 4 * t, false);
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[t] + w[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(4 * i, h[i], false);
  return out;
}
function hmacSha256Pure(key, msg) {
  let k = key.length > 64 ? sha256Pure(key) : key;
  const pad = new Uint8Array(64);
  pad.set(k);
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) { inner[i] = pad[i] ^ 0x36; outer[i] = pad[i] ^ 0x5c; }
  inner.set(msg, 64);
  outer.set(sha256Pure(inner), 64);
  return sha256Pure(outer);
}
function hkdfSha256Pure(ikm, salt, info, len) {
  if (len > 255 * 32) trap('crypto', 'HKDF output length out of range', null);
  const prk = hmacSha256Pure(salt.length ? salt : new Uint8Array(32), ikm);
  const out = new Uint8Array(len);
  let prev = new Uint8Array(0);
  for (let i = 0, pos = 0; pos < len; i++) {
    const block = new Uint8Array(prev.length + info.length + 1);
    block.set(prev); block.set(info, prev.length); block[block.length - 1] = i + 1;
    prev = hmacSha256Pure(prk, block);
    out.set(prev.subarray(0, Math.min(32, len - pos)), pos);
    pos += 32;
  }
  return out;
}
const webRandom = (n) => {
  if (typeof n !== 'bigint' || n < 0n || n > 65536n) trap('crypto', 'randomBytes: length must be 0..65536', null);
  const out = new Uint8Array(Number(n));
  for (let i = 0; i < out.length; i += 65536) globalThis.crypto.getRandomValues(out.subarray(i, i + 65536));
  return out;
};
const noBrowser = (name) => () => trap('crypto', `crypto::unsupported: ${name} is not available in the browser build`, null);
export const browserCrypto = {
  'crypto::sha256': ([b]) => sha256Pure(asBytes(b, 'value')),
  'crypto::hmac_sha256': ([k, m]) => hmacSha256Pure(secretBytes(k, 'key'), asBytes(m, 'message')),
  'crypto::hkdf_sha256': ([ikm, salt, info, len]) => mkSecret(hkdfSha256Pure(secretBytes(ikm, 'ikm'), asBytes(salt, 'salt'), asBytes(info, 'info'), Number(len))),
  'crypto::blake2b': ([b]) => argon2Reference.blake2b(asBytes(b, 'value'), 64),
  'crypto::random_bytes': ([n]) => webRandom(n),
  'crypto::random_secret': ([n]) => mkSecret(webRandom(n)),
  'crypto::prove': noBrowser('ed25519'),
  'crypto::verify_proof': noBrowser('ed25519'),
  'crypto::verified_payload': ([v]) => v.slice(),
  'crypto::proof_to_bytes': ([p]) => asBytes(p, 'proof').slice(),
  'crypto::proof_from_bytes': ([b]) => (proofParse(asBytes(b, 'bytes')) ? asBytes(b, 'bytes').slice() : null),
  'crypto::secure_id': () => Array.from(webRandom(16), (b) => b.toString(16).padStart(2, '0')).join(''),
  'crypto::secure_id_parse': ([s]) => (/^[0-9a-f]{32}$/.test(s) ? s : null),
  'crypto::ed25519_generate': noBrowser('ed25519'),
  'crypto::sha512': noBrowser('sha512'),
  'crypto::sha3_256': noBrowser('sha3_256'),
  'crypto::aead_seal': noBrowser('chacha20-poly1305'),
  'crypto::aead_open': noBrowser('chacha20-poly1305'),
  'crypto::aes_gcm_seal': noBrowser('aes-256-gcm'),
  'crypto::aes_gcm_open': noBrowser('aes-256-gcm'),
  'crypto::ed25519_public': noBrowser('ed25519'),
  'crypto::ed25519_sign': noBrowser('ed25519'),
  'crypto::ed25519_verify': noBrowser('ed25519'),
  'crypto::secret_eq': ([a, b]) => {
    const x = secretBytes(a, 'a');
    const y = secretBytes(b, 'b');
    if (x.length !== y.length) return false;
    let d = 0;
    for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
    return d === 0;
  },
};
if (!IS_NODE) Object.assign(crypto, browserCrypto);

// ---- core ----
//
// The Result and optional helpers every program uses. A Result is the same variant value
// the interpreter builds: {$e: 'Result', tag: 'Ok'|'Err', vals: [...]}, with the error
// payload a StdError struct carrying `code` and `message`.
// The text behind a Result or behind an error value. A bound error is a plain struct, so it
// is read by field name; a Result carries its error in vals[0]. Both forms are legal in Ruu.
const errorField = (v, field) => {
  if (isOk(v)) return '';
  if (isErr(v)) return v.vals[0].f[field];
  if (v && typeof v === 'object' && v.$s === 'StdError' && v.f) return v.f[field];
  throw new BadArg('std::bad_arg', 'expected a Result or an error value');
};

let structFieldTable = {};
let structFieldTypeTable = {};
export function setStructFields(t) { structFieldTable = t; }
export function setStructFieldTypes(t) { structFieldTypeTable = t; }
export const core = {
  'reflect::field_names': ([v]) => {
    const x = deref(v);
    const names = x && typeof x === 'object' && x.$s ? structFieldTable[x.$s] : null;
    if (!names) throw new BadArg('std::bad_arg', 'reflect::field_names needs a struct value');
    return { $vec: names.slice() };
  },
  // Same refusal as the interpreter: the js runtime is dynamically typed, so it has no static
  // field types to report. The compiled backends do.
  'reflect::field_types': ([v]) => {
    const x = deref(v);
    const types = x && typeof x === 'object' && x.$s ? structFieldTypeTable[x.$s] : null;
    if (!types) throw new BadArg('std::bad_arg', 'reflect::field_types needs a struct value');
    return { $vec: types.slice() };
  },
  'reflect::variant_name': ([v]) => {
    const x = deref(v);
    if (x && typeof x === 'object' && x.$e && typeof x.tag === 'string') return x.tag;
    throw new BadArg('std::bad_arg', 'reflect::variant_name needs an enum value');
  },
  'core::type_name': ([v]) => typeNameOf(deref(v)),
  // The argument is a reference (`&a`), so the referent is what gets cloned. Cloning the
  // wrapper gave a program a handle to the same value instead of a copy of it.
  'core::clone': ([v]) => clone(deref(v)),
  'core::equal': ([a, b]) => deepEq(deref(a), deref(b)),
  'core::to_int': ([v]) => result(() => toInt(deref(v))),
  'core::to_float': ([v]) => result(() => toFloat(deref(v))),
  'core::to_bool': ([v]) => result(() => toBool(deref(v))),
  'core::ok': ([v]) => variant('Result', 'Ok', [v]),
  'core::err': ([code, message]) => variant('Result', 'Err', [struct('StdError', { code, message })]),
  'core::is_ok': ([r]) => isOk(deref(r)),
  'core::is_err': ([r]) => isErr(deref(r)),
  'core::unwrap_or': ([r, fallback]) => { const v = deref(r); return isOk(v) ? v.vals[0] : fallback; },
  // `match` binds `Result::Err(e)` to the error itself, not to the Result, so both forms have
  // to work: a whole Result, and an error value that came out of a match arm.
  'core::error_code': ([r]) => errorField(deref(r), 'code'),
  'core::error_message': ([r]) => errorField(deref(r), 'message'),
  'core::is_none': ([v]) => deref(v) === null || deref(v) === undefined,
  'core::or_else': ([v, fallback]) => { const x = deref(v); return x === null || x === undefined ? fallback : x; },
};

const isOk = (r) => r && r.$e === 'Result' && r.tag === 'Ok';
const isErr = (r) => r && r.$e === 'Result' && r.tag === 'Err';

// A fallible conversion: a bad argument becomes Err(StdError), the way std/values.js does it.
function result(fn) {
  try {
    return variant('Result', 'Ok', [fn()]);
  } catch (e) {
    return variant('Result', 'Err', [struct('StdError', { code: e.code ?? 'std::bad_arg', message: e.message })]);
  }
}

function typeNameOf(v) {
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


// The conversion helpers below match std/core.js message for message, so the two backends
// give the same Result for the same input. `convName` is the interpreter's own type word
// (int, float, vec, struct:Name ...), which is only used inside these messages: it is not
// core::type_name, which has its own, separately reported, disagreement.
function convName(v) {
  if (v === undefined) return 'unit';
  if (v === null) return 'none';
  if (typeof v === 'bigint') return 'int';
  if (typeof v === 'number') return 'float';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return 'string';
  if (v instanceof Uint8Array) return 'bytes';
  if (typeof v !== 'object') return 'unknown';
  if (v.$secret) return 'secret';
  if (isDec(v)) return v.m ? 'money' : 'decimal';
  if (Array.isArray(v)) return 'array';
  if (v.$vec) return 'vec';
  if (v.$s) return `struct:${v.$s}`;
  if (v.$e) return `enum:${v.$e}`;
  if (v.$t) return 'tuple';
  if ('$r' in v) return 'reference';
  return 'unknown';
}
const decText = (v) => {
  const neg = v.u < 0n;
  let digits = (neg ? -v.u : v.u).toString();
  if (v.s === 0) return (neg ? '-' : '') + digits;
  digits = digits.padStart(v.s + 1, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -v.s)}.${digits.slice(-v.s)}`;
};
const convFail = (code, message) => { const e = new Error(message); e.code = code; return e; };
const I64LO = -(1n << 63n), I64HI = (1n << 63n) - 1n;

const toInt = (v) => {
  if (typeof v === 'bigint') {
    if (v < I64LO || v > I64HI) throw convFail('std::overflow', `${v} does not fit in int64`);
    return v;
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw convFail('std::bad_arg', 'cannot convert a non-finite float to int64');
    const t = BigInt(Math.trunc(v));
    if (t < I64LO || t > I64HI) throw convFail('std::overflow', `${v} does not fit in int64`);
    return t;
  }
  if (isDec(v)) {
    const t = v.u / pow10(v.s);
    if (t < I64LO || t > I64HI) throw convFail('std::overflow', `${decText(v)} does not fit in int64`);
    return t;
  }
  if (typeof v === 'boolean') return v ? 1n : 0n;
  if (typeof v === 'string') throw convFail('std::bad_arg', 'use string::parse_int to read an integer from text');
  throw convFail('std::bad_arg', `${convName(v)} cannot be converted to int64`);
};

const toFloat = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (isDec(v)) return Number(v.u) / Number(pow10(v.s));
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw convFail('std::bad_arg', `${convName(v)} cannot be converted to float64`);
};

const toBool = (v) => {
  if (typeof v === 'boolean') return v;
  throw convFail('std::bad_arg', `${convName(v)} cannot be converted to bool`);
};

// One entry point, like cryptoCall: a thrown error becomes a trap at the call position.
export function coreCall(name, args, where) {
  const fn = core[name];
  if (!fn) trap('internal', `no implementation for ${name}`, where);
  try {
    return fn(args);
  } catch (e) {
    if (e instanceof RuuTrap) throw e;
    trap('std', e && e.message ? e.message : String(e), where);
  }
}

// ---- the string natives ----
//
// These are the functions in std/string.js, implemented here so a compiled program can
// call them without the Ruu standard library at run time. They keep the same rules: an
// index counts code points rather than UTF-16 units, a range is half-open, and a bad
// argument comes back as an Err value with the same std:: code instead of throwing.
// THE RULE, IN ONE SENTENCE. This file is copied verbatim into a build output, so it cannot import
// the constant from std/values.js; the sentence is therefore duplicated here and in
// compiler/backend/llvm.js, and tests/nul_doors_set.test.js asserts the copies are identical.
const NUL_IN_STRING = 'a string is UTF-8 text and holds no U+0000; bytes is the type that can hold one';
const nulRefusal = (door, remedy) => {
  throw new BadArg('std::nul_in_string', `${door}: ${NUL_IN_STRING} - ${remedy}`);
};

class BadArg extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const okRes = (value) => ({ $e: 'Result', tag: 'Ok', vals: [value] });
const errRes = (code, message) => ({
  $e: 'Result',
  tag: 'Err',
  vals: [{ $s: 'StdError', f: { code: String(code), message: String(message) } }],
});

const safeNative = (fn) => (...args) => {
  try {
    return fn(...args);
  } catch (e) {
    if (e instanceof BadArg) return errRes(e.code, e.message);
    if (e instanceof RangeError) return errRes('std::range', e.message);
    return errRes('std::internal', e && e.message ? e.message : String(e));
  }
};

const charsOf = (s) => Array.from(s);
// The characters string::trim removes, so the js backend and the native std_is_ws agree.
const isWsChar = (ch) => /\p{White_Space}/u.test(ch) || ch === '\uFEFF';
const checkStr = (v, what = 'value') => {
  if (typeof v !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return v;
};
const MAX_TEXT = 1 << 20;

// An index argument: a non-negative integer that fits in a JS number.
const strIndex = (v, what = 'index') => {
  if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `${what} must be an integer`);
  if (v < 0n) throw new BadArg('std::out_of_range', `${what} must not be negative`);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadArg('std::out_of_range', `${what} is too large`);
  return Number(v);
};

const I64_MIN = -(1n << 63n), I64_MAX = (1n << 63n) - 1n;

function sliceText(s, start, end) {
  const cs = charsOf(s);
  const lo = strIndex(start, 'start');
  const hi = strIndex(end, 'end');
  if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
  if (hi > cs.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the string (${cs.length})`);
  return cs.slice(lo, hi).join('');
}

const str = {
  'string::split': safeNative((s, sep) => {
    checkStr(s, 'text');
    checkStr(sep, 'separator');
    return { $vec: sep === '' ? charsOf(s) : s.split(sep) };
  }),
  'string::join': safeNative((parts, sep) => {
    checkStr(sep, 'separator');
    const items = parts && parts.$vec ? parts.$vec : Array.isArray(parts) ? parts : null;
    if (!items) throw new BadArg('std::bad_arg', 'join needs a Vec<string>');
    for (const p of items) if (typeof p !== 'string') throw new BadArg('std::bad_arg', 'join needs a Vec<string>');
    return items.join(sep);
  }),
  'string::trim': safeNative((s) => checkStr(s).trim()),
  'string::split_whitespace': safeNative((s) => {
    const cs = charsOf(checkStr(s));
    const out = [];
    let cur = '';
    for (const ch of cs) {
      if (isWsChar(ch)) { if (cur !== '') { out.push(cur); cur = ''; } } else cur += ch;
    }
    if (cur !== '') out.push(cur);
    return { $vec: out };
  }),
  'string::insert': safeNative((s, at, ins) => {
    const cs = charsOf(checkStr(s));
    const k = strIndex(at);
    if (k > cs.length) throw new BadArg('std::out_of_range', `index ${k} is past the end of the string (${cs.length})`);
    return okRes(cs.slice(0, k).join('') + checkStr(ins) + cs.slice(k).join(''));
  }),
  'string::remove': safeNative((s, at, count) => {
    const cs = charsOf(checkStr(s));
    const k = strIndex(at);
    const n = strIndex(count, 'count');
    if (k > cs.length) throw new BadArg('std::out_of_range', `index ${k} is past the end of the string (${cs.length})`);
    if (n > cs.length - k) throw new BadArg('std::out_of_range', `removing ${n} from ${k} runs past the end of the string (${cs.length})`);
    return okRes(cs.slice(0, k).join('') + cs.slice(k + n).join(''));
  }),
  'string::trim_matches': safeNative((s, set) => {
    const cs = charsOf(checkStr(s));
    const drop = new Set(charsOf(checkStr(set)));
    let a = 0;
    let b = cs.length;
    while (a < b && drop.has(cs[a])) a += 1;
    while (b > a && drop.has(cs[b - 1])) b -= 1;
    return cs.slice(a, b).join('');
  }),
  'string::trim_start': safeNative((s) => checkStr(s).trimStart()),
  'string::trim_end': safeNative((s) => checkStr(s).trimEnd()),
  'string::replace': safeNative((s, from, to) => {
    checkStr(s, 'text');
    checkStr(from, 'pattern');
    checkStr(to, 'replacement');
    if (from === '') throw new BadArg('std::bad_arg', 'replace needs a non-empty pattern');
    // A function replacement keeps `to` literal; String#replace would read $& and $$ in it.
    return s.replace(from, () => to);
  }),
  'string::replace_all': safeNative((s, from, to) => {
    checkStr(s, 'text');
    checkStr(from, 'pattern');
    checkStr(to, 'replacement');
    if (from === '') throw new BadArg('std::bad_arg', 'replace_all needs a non-empty pattern');
    return s.split(from).join(to);
  }),
  // Non-cryptographic content hash: table keys and cheap comparison, never security, and not stable
  // across releases. FNV-1a 64 over the UTF-8 BYTES - two strings that share codepoints and differ in
  // encoding must not share a key - with `seed` as the offset basis. The accumulator wraps on
  // purpose, so the value is a bit pattern, returned signed because the language has one 64-bit type.
  'string::hash': safeNative((s, seed) => {
    const text = checkStr(s);
    if (typeof seed !== 'bigint') throw new BadArg('std::bad_arg', 'seed must be an integer');
    const bytes = new TextEncoder().encode(text);
    let h = BigInt.asUintN(64, seed);
    for (let i = 0; i < bytes.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(bytes[i])) * 1099511628211n);
    return BigInt.asIntN(64, h);
  }),
  'string::find': safeNative((s, needle) => {
    checkStr(s, 'text');
    checkStr(needle, 'pattern');
    const at = s.indexOf(needle);
    if (at < 0) return null;
    return BigInt(charsOf(s.slice(0, at)).length);
  }),
  'string::rfind': safeNative((s, needle) => {
    checkStr(s, 'text');
    checkStr(needle, 'pattern');
    const at = s.lastIndexOf(needle);
    if (at < 0) return null;
    return BigInt(charsOf(s.slice(0, at)).length);
  }),
  'string::contains': safeNative((s, needle) => {
    checkStr(s, 'text');
    checkStr(needle, 'pattern');
    return s.includes(needle);
  }),
  'string::starts_with': safeNative((s, prefix) => {
    checkStr(s, 'text');
    checkStr(prefix, 'prefix');
    return s.startsWith(prefix);
  }),
  'string::ends_with': safeNative((s, suffix) => {
    checkStr(s, 'text');
    checkStr(suffix, 'suffix');
    return s.endsWith(suffix);
  }),
  'string::count': safeNative((s, needle) => {
    checkStr(s, 'text');
    checkStr(needle, 'pattern');
    if (needle === '') return BigInt(charsOf(s).length + 1);
    let n = 0n, from = 0;
    for (;;) {
      const at = s.indexOf(needle, from);
      if (at < 0) return n;
      n += 1n;
      from = at + needle.length;
    }
  }),
  'string::to_upper': safeNative((s) => checkStr(s).toUpperCase()),
  'string::to_lower': safeNative((s) => checkStr(s).toLowerCase()),
  'string::repeat': safeNative((s, n) => {
    checkStr(s, 'text');
    const k = strIndex(n, 'count');
    if (charsOf(s).length * k > MAX_TEXT) throw new BadArg('std::out_of_range', 'repeated text would be too large');
    return s.repeat(k);
  }),
  'string::slice': safeNative((s, start, end) => okRes(sliceText(checkStr(s), start, end))),
  'string::char_len': safeNative((s) => BigInt(charsOf(checkStr(s)).length)),
  'string::byte_len': safeNative((s) => BigInt(new TextEncoder().encode(checkStr(s)).length)),
  'string::chars': safeNative((s) => ({ $vec: charsOf(checkStr(s)) })),
  'string::reverse': safeNative((s) => charsOf(checkStr(s)).reverse().join('')),
  'string::is_alphabetic': safeNative((s) => /^[\p{Alphabetic}]+$/u.test(checkStr(s))),
  'string::is_ascii': safeNative((s) => /^[\x00-\x7f]*$/.test(checkStr(s))),
  'string::is_valid_identifier': safeNative((s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(checkStr(s))),
  'string::is_numeric_text': safeNative((s) => /^[+-]?[0-9]+$/.test(checkStr(s))),
  'string::has_control_chars': safeNative((s) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(checkStr(s))),
  'string::max_len_ok': safeNative((s, n) => {
    checkStr(s, 'text');
    if (typeof n !== 'bigint') throw new BadArg('std::bad_arg', 'limit must be an integer');
    if (n < 0n) throw new BadArg('std::bad_arg', 'limit must not be negative');
    return BigInt(charsOf(s).length) <= n;
  }),
  'string::is_digit': safeNative((s) => /^[\p{Nd}]+$/u.test(checkStr(s))),
  'string::is_alphanumeric': safeNative((s) => /^[\p{Alphabetic}\p{Nd}]+$/u.test(checkStr(s))),
  'string::is_whitespace': safeNative((s) => /^[\p{White_Space}]+$/u.test(checkStr(s))),
  'string::is_uppercase': safeNative((s) => /^[\p{Uppercase}]+$/u.test(checkStr(s))),
  'string::is_lowercase': safeNative((s) => /^[\p{Lowercase}]+$/u.test(checkStr(s))),
  'string::is_punctuation': safeNative((s) => /^[\p{P}]+$/u.test(checkStr(s))),
  'string::is_empty': safeNative((s) => checkStr(s).length === 0),
  'string::pad_left': safeNative((s, width, fill) => {
    checkStr(s, 'text');
    const w = strIndex(width, 'width');
    checkStr(fill, 'fill');
    const f = charsOf(fill);
    if (f.length !== 1) throw new BadArg('std::bad_arg', 'fill must be exactly one code point');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const n = charsOf(s).length;
    if (n >= w) return s;
    return f[0].repeat(w - n) + s;
  }),
  'string::pad_right': safeNative((s, width, fill) => {
    checkStr(s, 'text');
    const w = strIndex(width, 'width');
    checkStr(fill, 'fill');
    const f = charsOf(fill);
    if (f.length !== 1) throw new BadArg('std::bad_arg', 'fill must be exactly one code point');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const n = charsOf(s).length;
    if (n >= w) return s;
    return s + f[0].repeat(w - n);
  }),
  'string::parse_int': safeNative((s) => {
    checkStr(s, 'text');
    const t = s.trim();
    if (!/^[+-]?\d+$/.test(t)) throw new BadArg('std::bad_number', `"${s}" is not an integer`);
    const v = BigInt(t);
    if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', `"${s}" does not fit in int64`);
    return okRes(v);
  }),
  'string::parse_float': safeNative((s) => {
    checkStr(s, 'text');
    const t = s.trim();
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) throw new BadArg('std::bad_number', `"${s}" is not a decimal float`);
    const v = Number(t);
    if (!Number.isFinite(v)) throw new BadArg('std::range', `"${s}" is not finite`);
    return okRes(v);
  }),
  'string::format_int': safeNative((v, width) => {
    if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', 'value must be an integer');
    if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', 'value does not fit in int64');
    const w = strIndex(width, 'width');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const neg = v < 0n;
    const digits = (neg ? -v : v).toString();
    // Width is the whole field, sign included, like printf's %05d.
    const room = neg ? Math.max(w - 1, 0) : w;
    return (neg ? '-' : '') + digits.padStart(room, '0');
  }),
  'string::compare': safeNative((a, b) => {
    checkStr(a, 'a');
    checkStr(b, 'b');
    return a < b ? -1n : a > b ? 1n : 0n;
  }),
  'string::lines': safeNative((s) => {
    checkStr(s, 'text');
    const body = s.endsWith('\n') ? s.slice(0, -1) : s;
    // A line ends at \n or \r\n; the \r of a CRLF is not part of the line. A lone \r stays.
    return { $vec: body === '' ? [] : body.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)) };
  }),

};

// A `&Vec<string>` argument arrives as a reference; the natives work on the value, which
// is what the interpreter hands them too.
// Native-only std namespaces (img::, text::, sql::): the js backend compiles calls to this so a
// program typechecks and fails with the same error the interpreter stub raises.
export function nativeCall(name, where) {
  const ns = String(name).split('::')[0];
  // sdl3:: is the vendored SDL3 engine. The native behind it is registered from std/sdl.js, which
  // throws, and `safe` turns that throw into Err(std::internal, <that sentence>); the interpreter
  // then traps it at the call site, because every sdl3:: function returns a plain int64 or string.
  // This runtime is copied verbatim into every build and cannot import that module, so the sentence
  // is repeated here word for word. tests/std_differential.test.js is what keeps the two from
  // drifting: it runs the same generated sdl3 call on both sides and compares the trap, so a
  // one-character difference in this string is a failing test rather than two answers nobody read.
  if (ns === 'sdl3') return valueOnly(name, errRes('std::internal', `${name} is Err(sdl::unsupported_backend): it needs the llvm backend, because the vendored SDL3 is host-only (SDL3's browser target is Emscripten, not wasi, and its Android build expects the NDK)`), where);
  const what = ns === 'img' ? 'img::decode needs the llvm backend (stb_image is native there)'
    : ns === 'text' ? 'text:: needs the llvm backend (FreeType + HarfBuzz + SheenBidi are native there)'
    : ns === 'sql' ? 'sql:: needs the llvm backend (SQLite is a native C library there; the interpreter and the js backend have no engine)'
    : ns === 'mz' ? 'zip:: needs the llvm or wasm backend (miniz is a native C library there; the interpreter and the js backend have no miniz)'
    : ns === 'ffi' ? 'ffi:: needs the llvm backend (dlopen is native there; the interpreter and the js backend cannot load a library)'
    : `${name} needs the llvm backend`;
  // A plain-returning namespace (img::, text::) traps this Err at the call site like the
  // interpreter; a Result-returning one (sql::) hands it back. valueOnly decides.
  return valueOnly(name, errRes(`${ns}::unsupported_backend`, what), where);
}

// ---- zip:: (compression and zip archives) ----
//
// The llvm and wasm backends run the vendored miniz, so their bytes are miniz's. Here node's zlib
// does the work: a real deflate implementation, and the one the platform already carries. Two
// consequences, both stated rather than papered over: the compressed bytes are NOT byte-identical
// to miniz's (different encoders, same format - either reads the other's output), and zip
// archives, which need a central-directory reader, are not here: a zip entry is miniz's reader,
// and these two backends answer Err(zip::unsupported_backend) for the archive calls.
const zipCode = (e, truncated) => {
  const c = String((e && e.code) || '');
  if (c === 'Z_BUF_ERROR') return 'zip::truncated';
  if (c === 'Z_DATA_ERROR') return 'zip::bad_data';
  return truncated;
};
const zipBytes = (v, what) => {
  const b = deref(v);
  if (!(b instanceof Uint8Array)) throw new BadArg('std::bad_arg', `${what} must be a bytes value`);
  return b;
};
const zipLevel = (v) => {
  const n = Number(deref(v));
  if (!Number.isFinite(n) || n < 0 || n > 10) throw new BadArg('zip::bad_arg', 'the level is 0 to 10 (0 stores, 6 is the default, 9 the best)');
  return n > 9 ? 9 : n; // node's zlib stops at 9; miniz has a 10th setting and the native backends use it
};
const zipRun = (fn, args, what) => {
  try {
    return okRes(new Uint8Array(fn(...args)));
  } catch (e) {
    throw new BadArg(zipCode(e, 'zip::failed'), `${what}: ${e && e.message ? e.message : String(e)}`);
  }
};
const zip = {
  'mz::gzip': (b, level) => zipRun((d, o) => hostZlib.gzipSync(d, o), [zipBytes(b, 'data'), { level: zipLevel(level) }], 'zip::gzip'),
  'mz::zlib': (b, level) => zipRun((d, o) => hostZlib.deflateSync(d, o), [zipBytes(b, 'data'), { level: zipLevel(level) }], 'zip::zlib'),
  'mz::deflate': (b, level) => zipRun((d, o) => hostZlib.deflateRawSync(d, o), [zipBytes(b, 'data'), { level: zipLevel(level) }], 'zip::deflate'),
  'mz::inflate': (b) => zipRun((d) => hostZlib.inflateRawSync(d), [zipBytes(b, 'data')], 'zip::inflate'),
  // A gzip OR zlib container, decided by trying both: node will not sniff for us.
  'mz::gunzip': (b) => {
    const d = zipBytes(b, 'data');
    if (d.length === 0) throw new BadArg('zip::bad_data', 'there is no compressed data in an empty value');
    try {
      return okRes(new Uint8Array(hostZlib.gunzipSync(d)));
    } catch (e) {
      if (String(e && e.code) === 'Z_BUF_ERROR') throw new BadArg('zip::truncated', 'the gzip stream ends before its trailer (truncated)');
    }
    try {
      return okRes(new Uint8Array(hostZlib.inflateSync(d)));
    } catch (e) {
      throw new BadArg(zipCode(e, 'zip::bad_data'), `the data is not a valid gzip or zlib stream: ${e && e.message ? e.message : String(e)}`);
    }
  },
};
// The archive calls are miniz's reader and writer, and neither backend here has one.
const ZIP_ARCHIVE = /^mz::(open|count|name|size|find|read|close|create|add|finish|abort)$/;

export function zipCall(name, args, where) {
  const fn = zip[name];
  if (fn) return valueOnly(name, safeNative(fn)(...args.map(deref)), where);
  if (ZIP_ARCHIVE.test(name)) {
    return valueOnly(name, errRes('zip::unsupported_backend', 'zip archives need the llvm or wasm backend (miniz reads and writes them there); the interpreter and the js backend have the stream functions only'), where);
  }
  throw new Error(`no implementation for ${name}`);
}

// ---- rx:: (regular expressions) ----
//
// The llvm and wasm backends run the vendored PCRE2; here node's RegExp does the work, and the
// difference between the two engines is a MEASURED LIST rather than an assumption: of 22 patterns
// compiled in both, ECMAScript rejects ten that PCRE2 accepts (the table below). The other twelve -
// literals, classes, greedy and lazy quantifiers, groups, alternation, ^ $, \d \w \s \b, named groups
// with \k<n>, backreferences, lookahead, lookbehind, \p{...} - are the core this side runs.
//
// A pattern that uses one of the ten is refused at compile time with regex::unsupported_syntax naming
// the construct, rather than run on an engine that would match it differently. Spans are BYTES, like
// the native side's: node answers UTF-16 indices and they are converted at the boundary, so the Ruu
// face has one rule on every backend. The same engine is in std/regex.js for the interpreter, because
// this runtime is copied verbatim into every build and cannot import it; tests/regex_equivalence.test.js
// is what keeps the two answers identical.
const rx = (() => {
  const ENC = new TextEncoder();
  const DEC = new TextDecoder();
  const PCRE2_ONLY = [
    [/[+*?]\+|\{\d+(,\d*)?\}\+/, 'a possessive quantifier (a++, a{2}+)'],
    [/\(\?>/, 'an atomic group (?>...)'],
    [/\[\[:/, 'a POSIX character class ([[:alpha:]])'],
    [/\(\?[a-zA-Z-]+\)/, 'inline flags ((?i), (?s), ...)'],
    [/\\K/, '\\K (reset the match start)'],
    [/\(\?R\)|\(\?\d+\)|\(\?&/, 'recursion ((?R), (?1), (?&name))'],
    [/\\Q[\s\S]*\\E/, '\\Q...\\E (literal quoting)'],
    [/\\[hHvV]/, '\\h or \\v (horizontal and vertical whitespace classes)'],
    [/\\[AzZ]/, '\\A, \\z or \\Z (absolute anchors)'],
  ];
  // PCRE2's $ matches at the end of the subject AND immediately before a final newline; ECMAScript's
  // matches only at the end unless the m flag is on, where both engines agree again. So an unescaped $
  // outside a character class, with m off, is rewritten to a zero-width lookahead with PCRE2's meaning:
  // (?=\n?$). A lookahead consumes nothing, so the span is unchanged. The dollar-newline line in
  // tests/regex/equivalence.ruu is the case that forced this.
  function pcreDollar(pattern, multiline) {
    if (multiline) return pattern;
    let out = '';
    let inClass = false;
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '\\') { out += c + (pattern[i + 1] === undefined ? '' : pattern[i + 1]); i++; continue; }
      if (inClass) { out += c; if (c === ']') inClass = false; continue; }
      if (c === '[') { inClass = true; out += c; continue; }
      if (c === '$') { out += '(?=\\n?$)'; continue; }
      out += c;
    }
    return out;
  }
  const HANDLES = new Map();
  let next = 1n;
  const handleArg = (v) => {
    if (typeof v !== 'bigint') throw new BadArg('regex::bad_handle', 'a pattern handle must be an integer');
    return v;
  };
  const state = (h) => {
    const id = handleArg(h);
    const st = HANDLES.get(id);
    if (!st) throw new BadArg('regex::bad_handle', 'no compiled pattern for handle ' + id + ' (it was freed, or it was never one of this module\'s)');
    return st;
  };
  const groupLayout = (pattern) => {
    const names = new Map();
    let count = 0;
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === '\\') { i++; continue; }
      if (c === '[') { for (i++; i < pattern.length && pattern[i] !== ']'; i++) if (pattern[i] === '\\') i++; continue; }
      if (c !== '(') continue;
      if (pattern[i + 1] !== '?') { count++; continue; }
      const n = pattern[i + 2];
      if (n === '<' && pattern[i + 3] !== '=' && pattern[i + 3] !== '!') {
        count++;
        const close = pattern.indexOf('>', i + 3);
        if (close > 0) names.set(pattern.slice(i + 3, close), count);
      }
    }
    return { count, names };
  };
  const b2i = (text, bytes, from) => (from <= 0 ? 0 : from >= bytes.length ? text.length : DEC.decode(bytes.subarray(0, from)).length);
  const i2b = (text, idx) => (idx <= 0 ? 0 : ENC.encode(text.slice(0, idx)).length);
  return {
    'rx::compile': (pattern, opts) => {
      checkStr(pattern, 'pattern');
      const o = Number(opts ?? 0n);
      for (const [re, label] of PCRE2_ONLY) {
        if (re.test(pattern)) {
          throw new BadArg('regex::unsupported_syntax', 'the pattern uses ' + label + ', which PCRE2 has and ECMAScript does not. This backend refuses it rather than matching differently; the same pattern compiles on the llvm and wasm backends');
        }
      }
      if (o & 8) throw new BadArg('regex::unsupported_syntax', 'EXTENDED (free-spacing) mode has no ECMAScript equivalent, so this backend refuses it rather than ignoring the flag');
      // 'u' is what makes \p{L} a Unicode property rather than a literal 'p{L}', and it is the same
      // reading PCRE2 has with PCRE2_UTF and PCRE2_UCP off: \w and \d stay ASCII, \p{...} is Unicode.
      let flags = 'gdu';
      if (o & 1) flags += 'i';
      if (o & 2) flags += 'm';
      if (o & 4) flags += 's';
      let re;
      try { re = new RegExp(pcreDollar(pattern, (o & 2) !== 0), flags); } catch (e) { throw new BadArg('regex::bad_pattern', String(e.message)); }
      const { count, names } = groupLayout(pattern);
      const h = next++;
      HANDLES.set(h, { re, count, names, last: null });
      return h;
    },
    'rx::match': (h, text, from) => {
      const st = state(h);
      checkStr(text, 'subject');
      const bytes = ENC.encode(text);
      const at = Number(numArg(from, 'from'));
      // A start past the end of the subject cannot match, and it must say so rather than clamp to the
      // end: an empty match AT the end is legal and repeats forever if the caller then steps past it.
      if (at > bytes.length) { st.last = null; return -1n; }
      st.re.lastIndex = b2i(text, bytes, at);
      const m = st.re.exec(text);
      if (!m) { st.last = null; return -1n; }
      const spans = [];
      for (let i = 0; i < m.length; i++) {
        const idx = m.indices ? m.indices[i] : null;
        spans.push(idx ? [i2b(text, idx[0]), i2b(text, idx[1])] : [-1, -1]);
      }
      st.last = spans;
      return BigInt(spans[0][0]);
    },
    'rx::groups': (h) => BigInt(1 + state(h).count),
    'rx::start': (h, i) => {
      const st = state(h);
      const k = Number(numArg(i, 'group'));
      return !st.last || k < 0 || k >= st.last.length ? -1n : BigInt(st.last[k][0]);
    },
    'rx::end': (h, i) => {
      const st = state(h);
      const k = Number(numArg(i, 'group'));
      return !st.last || k < 0 || k >= st.last.length ? -1n : BigInt(st.last[k][1]);
    },
    'rx::name_index': (h, name) => {
      const at = state(h).names.get(String(name));
      return at === undefined ? -1n : BigInt(at);
    },
    'rx::free': (h) => (HANDLES.delete(handleArg(h)) ? 1n : 0n),
  };
})();

export function rxCall(name, args, where) {
  const fn = rx[name];
  if (!fn) throw new Error('no implementation for ' + name);
  return valueOnly(name, safeNative(fn)(...args.map(deref)), where);
}

export function strCall(name, args, where) {
  const fn = str[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the collection natives ----
//
// The functions in std/collections.js: Vec helpers that never mutate their argument, and
// the two ordered collections, Map (string keys, int64 values) and StrSet, both kept as
// sorted parallel vectors with binary-search lookup. Same value shapes, same errors.
const toVec = (items) => ({ $vec: items });

const vecItems = (v) => {
  if (v && Array.isArray(v.$vec)) return v.$vec;
  if (Array.isArray(v)) return v;
  throw new BadArg('std::bad_arg', 'value must be a Vec or array');
};

const numArg = (v, what = 'value') => {
  if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `${what} must be an integer`);
  if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', `${what} does not fit in int64`);
  return v;
};

const cmpInt = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sortInts(items) {
  const out = items.map((v, i) => {
    if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `element ${i} is not an integer`);
    return v;
  });
  out.sort(cmpInt);
  return out;
}

function sortStrings(items) {
  const out = items.map((v, i) => {
    if (typeof v !== 'string') throw new BadArg('std::bad_arg', `element ${i} is not a string`);
    return v;
  });
  out.sort(cmpStr);
  return out;
}

function sortDecimals(items) {
  const out = items.map((v, i) => {
    if (!isDec(v)) throw new BadArg('std::bad_arg', `element ${i} is not a decimal`);
    return v;
  });
  out.sort((a, b) => {
    const [x, y] = alignDec(a, b);
    return cmpInt(x, y);
  });
  return out;
}

function uniqueSorted(items) {
  const out = [];
  for (const v of items) if (!out.length || !deepEq(out[out.length - 1], v)) out.push(v);
  return out;
}

const isMap = (v) => !!v && typeof v === 'object' && v.$s === 'Map' && v.f && v.f.keys && v.f.values;
const isSet = (v) => !!v && typeof v === 'object' && v.$s === 'StrSet' && v.f && v.f.items;

// ---- StrMap: string keys, string values, ordered by key (the Map's twin for text) ----
const isSMap = (v) => !!v && typeof v === 'object' && v.$s === 'StrMap' && v.f && v.f.keys && v.f.values;
const smapOf = (keys, values) => ({ $s: 'StrMap', f: { keys: { $vec: keys }, values: { $vec: values } } });
function smapParts(m) {
  if (!isSMap(m)) throw new BadArg('std::bad_arg', 'expected a StrMap');
  const keys = vecItems(m.f.keys), values = vecItems(m.f.values);
  if (keys.length !== values.length) throw new BadArg('std::corrupt_value', 'StrMap keys and values disagree in length');
  for (const k of keys) if (typeof k !== 'string') throw new BadArg('std::corrupt_value', 'StrMap keys must be strings');
  for (const v of values) if (typeof v !== 'string') throw new BadArg('std::corrupt_value', 'StrMap values must be strings');
  // Lookup is a binary search, so an unsorted or duplicated key list is a corrupt value,
  // never a silent miss. Build a StrMap with smap_new/smap_set, not a struct literal.
  for (let i = 1; i < keys.length; i++) {
    if (cmpStr(keys[i - 1], keys[i]) >= 0) throw new BadArg('std::corrupt_value', 'StrMap keys are not sorted and unique: build a StrMap with collections::smap_set, not a struct literal');
  }
  return [keys, values];
}
function smapSet(m, key, value) {
  const [keys, values] = smapParts(m);
  if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'StrMap keys must be strings');
  if (typeof value !== 'string') throw new BadArg('std::bad_arg', 'StrMap values must be strings');
  const k = keys.slice(), vals = values.slice();
  const at = search(k, key);
  if (at >= 0) { vals[at] = value; return smapOf(k, vals); }
  const i = -at - 1;
  k.splice(i, 0, key);
  vals.splice(i, 0, value);
  return smapOf(k, vals);
}
function smapKey(k) {
  if (typeof k !== 'string') throw new BadArg('std::bad_arg', 'StrMap keys must be strings');
  return k;
}

const mapOf = (keys, values) => { let root=null;for(let i=0;i<keys.length;i++)root=mput(root,keys[i],values[i]);return mapTree(root); };
const setOf = (items) => ({ $s: 'StrSet', f: { items: { $vec: items } } });

// Persistent AVL nodes share untouched subtrees. Public fields materialize on access,
// so code that edits Map.keys/values still gets an ordinary independent struct value.
const mapRoots = new WeakMap();
const mh = n => n ? n.h : 0;
const mn = n => n ? n.n : 0;
function mnode(k, v, l = null, r = null) { return { k, v, l, r, h: 1 + Math.max(mh(l), mh(r)), n: 1 + mn(l) + mn(r) }; }
function mbalance(k, v, l, r) {
  if (mh(l) > mh(r) + 1) {
    if (mh(l.l) < mh(l.r)) { const q = l.r; l = mnode(q.k, q.v, mnode(l.k,l.v,l.l,q.l),q.r); }
    return mnode(l.k,l.v,l.l,mnode(k,v,l.r,r));
  }
  if (mh(r) > mh(l) + 1) {
    if (mh(r.r) < mh(r.l)) { const q = r.l; r = mnode(q.k,q.v,q.l,mnode(r.k,r.v,q.r,r.r)); }
    return mnode(r.k,r.v,mnode(k,v,l,r.l),r.r);
  }
  return mnode(k,v,l,r);
}
function mput(n,k,v) {
  if (!n) return mnode(k,v);
  if (k === n.k) return mnode(k,v,n.l,n.r);
  return k < n.k ? mbalance(n.k,n.v,mput(n.l,k,v),n.r) : mbalance(n.k,n.v,n.l,mput(n.r,k,v));
}
function mfind(n,k) { while(n) { if(k===n.k)return n; n=k<n.k?n.l:n.r; } return null; }
function mremove(n,k) {
  if(!n)return null;
  if(k<n.k)return mbalance(n.k,n.v,mremove(n.l,k),n.r);
  if(k>n.k)return mbalance(n.k,n.v,n.l,mremove(n.r,k));
  if(!n.l)return n.r; if(!n.r)return n.l;
  let s=n.r;while(s.l)s=s.l;
  return mbalance(s.k,s.v,n.l,mremove(n.r,s.k));
}
function mentries(n, keys=[], values=[]) {
  if(n){mentries(n.l,keys,values);keys.push(n.k);values.push(n.v);mentries(n.r,keys,values);}
  return [keys,values];
}
// Reuse accessor descriptors rather than allocating closures for every update/copy.
const mapOwners = new WeakMap();
function materializeMap(fields) {
  const m=mapOwners.get(fields), root=mapRoots.get(m);
  const [keys,values]=mentries(root); mapRoots.delete(m);mapOwners.delete(fields);
  Object.defineProperties(fields,{keys:{value:{$vec:keys},writable:true,enumerable:true,configurable:true},values:{value:{$vec:values},writable:true,enumerable:true,configurable:true}});
}
const mapFields = {};
for(const field of ['keys','values'])mapFields[field]={enumerable:true,configurable:true,get(){materializeMap(this);return this[field];},set(v){materializeMap(this);this[field]=v;}};
function cloneMapTree() { return mapRoots.has(this)?mapTree(mapRoots.get(this)):undefined; }
const mapCloneDescriptor={value:cloneMapTree};
function mapTree(root) {
  const fields=Object.defineProperties({},mapFields),m={$s:'Map',f:fields};
  mapRoots.set(m,root);mapOwners.set(fields,m);
  Object.defineProperty(m,'$mapClone',mapCloneDescriptor);
  return m;
}
function mapRoot(m) {
  if(mapRoots.has(m))return mapRoots.get(m);
  const [keys,values]=mapParts(m);let root=null;
  for(let i=0;i<keys.length;i++)root=mput(root,keys[i],values[i]);
  return root;
}
function mapLookup(m,k) {
  if(typeof k!=='string')throw new BadArg('std::bad_arg','Map keys must be strings');
  return mfind(mapRoot(m),k);
}
function mapRemove(m,k) {
  if(typeof k!=='string')throw new BadArg('std::bad_arg','Map keys must be strings');
  return mapTree(mremove(mapRoot(m),k));
}

function mapParts(m) {
  if (mapRoots.has(m)) return mentries(mapRoots.get(m));
  if (!isMap(m)) throw new BadArg('std::bad_arg', 'expected a Map');
  const keys = vecItems(m.f.keys), values = vecItems(m.f.values);
  if (keys.length !== values.length) throw new BadArg('std::corrupt_value', 'Map keys and values disagree in length');
  for (const k of keys) if (typeof k !== 'string') throw new BadArg('std::corrupt_value', 'Map keys must be strings');
  for (const v of values) if (typeof v !== 'bigint') throw new BadArg('std::corrupt_value', 'Map values must be integers');
  return [keys, values];
}

function setParts(s) {
  if (!isSet(s)) throw new BadArg('std::bad_arg', 'expected a StrSet');
  const items = vecItems(s.f.items);
  for (const x of items) if (typeof x !== 'string') throw new BadArg('std::corrupt_value', 'StrSet items must be strings');
  // Binary search needs the items sorted and unique; a struct literal can break that.
  for (let i = 1; i < items.length; i++) {
    if (cmpStr(items[i - 1], items[i]) >= 0) throw new BadArg('std::corrupt_value', 'StrSet items are not sorted and unique: build a StrSet with collections::set_add, not a struct literal');
  }
  return items;
}

// The index of `key` in a sorted list, or -(insertion point) - 1 when it is not there.
function search(keys, key) {
  let lo = 0, hi = keys.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cmpStr(keys[mid], key);
    if (c === 0) return mid;
    if (c < 0) lo = mid + 1; else hi = mid - 1;
  }
  return -lo - 1;
}

function mapSet(m, key, value) {
  if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'Map keys must be strings');
  return mapTree(mput(mapRoot(m), key, numArg(value, 'value')));
}

function setAdd(s, x) {
  const items = setParts(s);
  if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
  const at = search(items, x);
  if (at >= 0) return s;
  const out = items.slice();
  out.splice(-at - 1, 0, x);
  return setOf(out);
}

const coll = {
  'collections::len': safeNative((v) => BigInt(vecItems(v).length)),
  'collections::is_empty': safeNative((v) => vecItems(v).length === 0),
  'collections::get': safeNative((v, i) => {
    const items = vecItems(v);
    const at = strIndex(i);
    if (at >= items.length) throw new BadArg('std::out_of_range', `index ${at} is out of range for length ${items.length}`);
    return okRes(items[at]);
  }),
  'collections::slice': safeNative((v, start, end) => {
    const items = vecItems(v);
    const lo = strIndex(start, 'start');
    const hi = strIndex(end, 'end');
    if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
    if (hi > items.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the vector (${items.length})`);
    return okRes(toVec(items.slice(lo, hi)));
  }),
  // The closure is a JS function here, called with the element itself. A trap inside it
  // propagates (these two are not wrapped in safeNative, which would turn it into an Err).
  'collections::map': (v, f) => toVec(vecItems(v).map((x) => f(clone(x)))),
  'collections::filter': (v, f) => toVec(vecItems(v).filter((x) => {
    const keep = f(clone(x));
    if (typeof keep !== 'boolean') throw new BadArg('std::bad_arg', 'filter needs a function that returns bool');
    return keep;
  }).map(clone)),
  'collections::concat': safeNative((a, b) => toVec([...vecItems(a), ...vecItems(b)])),
  'collections::reverse': safeNative((v) => toVec(vecItems(v).slice().reverse())),
  'collections::contains_int': safeNative((v, x) => {
    const want = numArg(x);
    return vecItems(v).some((e) => e === want);
  }),
  'collections::contains_string': safeNative((v, x) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    return vecItems(v).some((e) => e === x);
  }),
  'collections::index_of_int': safeNative((v, x) => {
    const want = numArg(x);
    const at = vecItems(v).findIndex((e) => e === want);
    return at < 0 ? null : BigInt(at);
  }),
  'collections::index_of_string': safeNative((v, x) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    const at = vecItems(v).findIndex((e) => e === x);
    return at < 0 ? null : BigInt(at);
  }),
  'collections::sort_int': safeNative((v) => toVec(sortInts(vecItems(v)))),
  'collections::sort_string': safeNative((v) => toVec(sortStrings(vecItems(v)))),
  'collections::sort_decimal': safeNative((v) => toVec(sortDecimals(vecItems(v)))),
  'collections::unique_int': safeNative((v) => toVec(uniqueSorted(sortInts(vecItems(v))))),
  'collections::unique_string': safeNative((v) => toVec(uniqueSorted(sortStrings(vecItems(v))))),
  'collections::sum_int': safeNative((v) => {
    let acc = 0n;
    for (const e of vecItems(v)) {
      acc += numArg(e);
      if (acc < I64_MIN || acc > I64_MAX) throw new BadArg('std::overflow', 'sum overflows int64');
    }
    return okRes(acc);
  }),
  'collections::min_int': safeNative((v) => {
    const items = vecItems(v);
    if (!items.length) return null;
    return sortInts(items)[0];
  }),
  'collections::max_int': safeNative((v) => {
    const items = vecItems(v);
    if (!items.length) return null;
    const s = sortInts(items);
    return s[s.length - 1];
  }),
  'collections::count_int': safeNative((v, x) => {
    const want = numArg(x);
    return BigInt(vecItems(v).filter((e) => e === want).length);
  }),

  // ---- Map: string keys, int64 values, ordered by key ----
  'collections::map_new': safeNative(() => mapOf([], [])),
  'collections::map_len': safeNative((m) => BigInt(mn(mapRoot(m)))),
  'collections::map_set': safeNative((m, k, v) => mapSet(m, k, v)),
  'collections::map_get': safeNative((m, k) => {
    return mapLookup(m,k)?.v ?? null;
  }),
  'collections::map_has': safeNative((m, k) => {
    return !!mapLookup(m,k);
  }),
  'collections::map_remove': safeNative((m, k) => {
    return mapRemove(m,k);
  }),
  'collections::map_keys': safeNative((m) => toVec(mapParts(m)[0].slice())),
  'collections::map_values': safeNative((m) => toVec(mapParts(m)[1].slice())),
  'collections::map_pairs': safeNative((m) => {
    const [keys, values] = mapParts(m);
    return toVec(keys.map((k, i) => ({ $t: [k, values[i]] })));
  }),
  'collections::map_merge': safeNative((a, b) => {
    const [ak, av] = mapParts(a);
    const [bk, bv] = mapParts(b);
    let out = mapOf(ak.slice(), av.slice());
    for (let i = 0; i < bk.length; i++) out = mapSet(out, bk[i], bv[i]);
    return out;
  }),

  // ---- StrMap: string keys, string values ----
  'collections::smap_new': safeNative(() => smapOf([], [])),
  'collections::smap_len': safeNative((m) => BigInt(smapParts(m)[0].length)),
  'collections::smap_set': safeNative((m, k, v) => smapSet(m, k, v)),
  'collections::smap_get': safeNative((m, k) => {
    const [keys, values] = smapParts(m);
    const at = search(keys, smapKey(k));
    return at >= 0 ? values[at] : null;
  }),
  'collections::smap_has': safeNative((m, k) => {
    const [keys] = smapParts(m);
    return search(keys, smapKey(k)) >= 0;
  }),
  'collections::smap_remove': safeNative((m, k) => {
    const [keys, values] = smapParts(m);
    const at = search(keys, smapKey(k));
    if (at < 0) return m;
    const ks = keys.slice(), vs = values.slice();
    ks.splice(at, 1); vs.splice(at, 1);
    return smapOf(ks, vs);
  }),
  'collections::smap_keys': safeNative((m) => toVec(smapParts(m)[0].slice())),
  'collections::smap_values': safeNative((m) => toVec(smapParts(m)[1].slice())),
  'collections::smap_pairs': safeNative((m) => {
    const [keys, values] = smapParts(m);
    return toVec(keys.map((k, i) => ({ $t: [k, values[i]] })));
  }),
  'collections::smap_merge': safeNative((a, b) => {
    const [ak, av] = smapParts(a);
    const [bk, bv] = smapParts(b);
    let out = smapOf(ak.slice(), av.slice());
    for (let i = 0; i < bk.length; i++) out = smapSet(out, bk[i], bv[i]);
    return out;
  }),

  // ---- StrSet: an ordered set of strings ----
  'collections::set_new': safeNative(() => setOf([])),
  'collections::set_len': safeNative((s) => BigInt(setParts(s).length)),
  'collections::set_add': safeNative((s, x) => setAdd(s, x)),
  'collections::set_has': safeNative((s, x) => {
    const items = setParts(s);
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
    return search(items, x) >= 0;
  }),
  'collections::set_remove': safeNative((s, x) => {
    const items = setParts(s);
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', 'StrSet items must be strings');
    const at = search(items, x);
    if (at < 0) return s;
    const out = items.slice();
    out.splice(at, 1);
    return setOf(out);
  }),
  'collections::set_items': safeNative((s) => toVec(setParts(s).slice())),
  'collections::set_union': safeNative((a, b) => {
    let out = setOf(setParts(a).slice());
    for (const x of setParts(b)) out = setAdd(out, x);
    return out;
  }),
  'collections::set_intersect': safeNative((a, b) => {
    const bi = setParts(b);
    return setOf(setParts(a).filter((x) => search(bi, x) >= 0));
  }),
  'collections::set_difference': safeNative((a, b) => {
    const bi = setParts(b);
    return setOf(setParts(a).filter((x) => search(bi, x) < 0));
  }),
  'collections::set_is_subset': safeNative((a, b) => {
    const bi = setParts(b);
    return setParts(a).every((x) => search(bi, x) >= 0);
  }),
};

export function collCall(name, args, where) {
  const fn = coll[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- std natives: the math, binary and json tables ----
//
// The math, binary and json natives below are the ones in std/math.js, std/binary.js and
// std/json.js. They follow the same convention as the rest of the standard library: a bad
// argument comes back as an Err value with a std:: code rather than throwing, so a program
// sees the same answer from the interpreter and from a compiled program.
//
// They reuse BadArg, okRes, errRes, safeNative, strIndex, numArg and I64_MIN/I64_MAX from
// the string and collections tables above. There is exactly one copy of each.

// ---- the math natives ----
//
// The functions in std/math.js: integer helpers, explicit-rounding division, and exact
// decimal arithmetic. A function that could round takes the scale and the rounding mode
// and returns Result; nothing rounds silently.
const ROUNDING_MODES = Object.freeze(['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even']);

const checkDec = (v, what = 'value') => {
  if (!isDec(v)) throw new BadArg('std::bad_arg', `${what} must be a decimal`);
  if (typeof v.s !== 'number' || v.s < 0 || v.s > 38) throw new BadArg('std::bad_scale', `${what} has an invalid scale`);
  return v;
};

// Rounds n/d the way the interpreter's div_round does, but as a value or a std error
// rather than a trap: the caller is a library function, not a program operator.
function mRoundDiv(n, d, mode) {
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
    case 'down': bump = false; break;
    case 'up': bump = true; break;
    case 'floor': bump = sign < 0n; break;
    case 'ceil': bump = sign > 0n; break;
    case 'half_up': bump = twice >= den; break;
    case 'half_down': bump = twice > den; break;
    case 'half_even': bump = twice > den || (twice === den && q % 2n !== 0n); break;
    default: throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
  }
  return bump ? q + sign : q;
}

function decRescale(v, scale, mode) {
  checkDec(v);
  const s = strIndex(scale, 'scale');
  if (s > 38) throw new BadArg('std::bad_scale', 'scale is too large (max 38)');
  const u = s >= v.s ? v.u * pow10(s - v.s) : mRoundDiv(v.u, pow10(v.s - s), mode);
  return mkDec(u, s, v.m);
}

function decFromText(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = text.trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) throw new BadArg('std::bad_decimal', `"${text}" is not a decimal number`);
  const neg = t.startsWith('-');
  const body = t.replace(/^[+-]/, '');
  const [i, f = ''] = body.split('.');
  if (f.length > 38) throw new BadArg('std::bad_scale', 'more than 38 fractional digits');
  const u = BigInt((i || '0') + f);
  return mkDec(neg ? -u : u, f.length, false);
}

const checkMode = (mode) => {
  if (typeof mode !== 'string') throw new BadArg('std::bad_arg', 'rounding mode must be a string');
  if (!ROUNDING_MODES.includes(mode)) throw new BadArg('std::bad_rounding_mode', `unknown rounding mode "${mode}"`);
  return mode;
};

const mAbsInt = (v) => {
  const x = numArg(v);
  if (x === I64_MIN) throw new BadArg('std::overflow', 'the absolute value of int64 min does not fit in int64');
  return x < 0n ? -x : x;
};

// gcd and lcm need the magnitude of int64 min, which has no int64 spelling of its own.
const magnitude = (v) => {
  const x = numArg(v);
  return x < 0n ? -x : x;
};

const gcd2 = (a, b) => {
  let x = magnitude(a), y = magnitude(b);
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return x;
};

function powInt(base, exp) {
  let b = numArg(base);
  const e = strIndex(exp, 'exponent');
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
  if (q > I64HI) throw new BadArg('std::overflow', 'integer division overflows int64');
  return q;
}
function divMod(a, b, mode) {
  const x = numArg(a), y = numArg(b);
  if (y === 0n) throw new BadArg('std::div_zero', 'division by zero');
  const q = x / y, r = x % y;
  if (r === 0n) return [q, 0n];
  const sign = (x < 0n) !== (y < 0n) ? -1n : 1n;
  switch (mode) {
    case 'trunc': return [q, r];
    case 'floor': return sign < 0n ? [q - 1n, r + y] : [q, r];
    case 'ceil': return sign > 0n ? [q + 1n, r - y] : [q, r];
    case 'euclid':
      // Euclidean: the remainder is never negative.
      if (r < 0n) return y > 0n ? [q - 1n, r + y] : [q + 1n, r - y];
      return [q, r];
    default: throw new BadArg('std::bad_arg', `unknown division mode "${mode}"`);
  }
}

const math = {
  // ---- sign and magnitude ----
  'math::abs_int': safeNative((v) => okRes(mAbsInt(v))),
  'math::abs_float': safeNative((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadArg('std::bad_arg', 'abs_float needs a finite float64');
    return Math.abs(v);
  }),
  'math::abs_decimal': safeNative((v) => {
    checkDec(v);
    return mkDec(v.u < 0n ? -v.u : v.u, v.s, v.m);
  }),
  'math::sign_int': safeNative((v) => {
    const x = numArg(v);
    return x > 0n ? 1n : x < 0n ? -1n : 0n;
  }),
  'math::sign_decimal': safeNative((v) => {
    checkDec(v);
    return v.u > 0n ? 1n : v.u < 0n ? -1n : 0n;
  }),

  // ---- min / max / clamp ----
  'math::min_int': safeNative((a, b) => (numArg(a) <= numArg(b) ? numArg(a) : numArg(b))),
  'math::max_int': safeNative((a, b) => (numArg(a) >= numArg(b) ? numArg(a) : numArg(b))),
  'math::min_float': safeNative((a, b) => {
    if (typeof a !== 'number' || typeof b !== 'number') throw new BadArg('std::bad_arg', 'min_float needs float64 values');
    return Math.min(a, b);
  }),
  'math::max_float': safeNative((a, b) => {
    if (typeof a !== 'number' || typeof b !== 'number') throw new BadArg('std::bad_arg', 'max_float needs float64 values');
    return Math.max(a, b);
  }),
  'math::clamp_int': safeNative((x, lo, hi) => {
    const v = numArg(x), l = numArg(lo), h = numArg(hi);
    if (l > h) throw new BadArg('std::bad_arg', 'clamp bounds are reversed');
    return okRes(v < l ? l : v > h ? h : v);
  }),
  'math::min_decimal': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y] = alignDec(a, b);
    return x <= y ? a : b;
  }),
  'math::max_decimal': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y] = alignDec(a, b);
    return x >= y ? a : b;
  }),

  // ---- powers and parity ----
  'math::pow_int': safeNative((b, e) => okRes(powInt(b, e))),
  'math::pow_float': safeNative((b, e) => {
    if (typeof b !== 'number' || typeof e !== 'number') throw new BadArg('std::bad_arg', 'pow_float needs float64 values');
    const r = fdPow(b, e);
    if (!Number.isFinite(r)) throw new BadArg('std::range', 'pow_float result is not finite');
    return r;
  }),
  'math::sqrt_float': safeNative((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new BadArg('std::bad_arg', 'sqrt_float needs a non-negative finite float64');
    return Math.sqrt(v);
  }),
  'math::is_even': safeNative((v) => numArg(v) % 2n === 0n),
  'math::is_odd': safeNative((v) => numArg(v) % 2n !== 0n),

  // ---- gcd / lcm ----
  'math::gcd': safeNative((a, b) => {
    const g = gcd2(a, b);
    // Only gcd(int64 min, 0) reaches 2^63, and that has no int64 spelling.
    if (g > I64_MAX) throw new BadArg('std::overflow', 'greatest common divisor does not fit in int64');
    return okRes(g);
  }),
  'math::lcm': safeNative((a, b) => {
    const g = gcd2(a, b);
    if (g === 0n) return okRes(0n);
    const l = (magnitude(a) / g) * magnitude(b);
    if (l > I64_MAX) throw new BadArg('std::overflow', 'least common multiple overflows int64');
    return okRes(l);
  }),

  // ---- integer division with explicit rules ----
  'math::div_floor': safeNative((a, b) => okRes(quot(divMod(a, b, 'floor')[0]))),
  'math::div_ceil': safeNative((a, b) => okRes(quot(divMod(a, b, 'ceil')[0]))),
  'math::div_trunc': safeNative((a, b) => okRes(quot(divMod(a, b, 'trunc')[0]))),
  'math::div_euclid': safeNative((a, b) => okRes(quot(divMod(a, b, 'euclid')[0]))),
  'math::rem_trunc': safeNative((a, b) => okRes(divMod(a, b, 'trunc')[1])),
  'math::rem_euclid': safeNative((a, b) => okRes(divMod(a, b, 'euclid')[1])),
  'math::div_rem': safeNative((a, b) => {
    const [q, r] = divMod(a, b, 'trunc');
    quot(q);
    return okRes({ $t: [q, r] });
  }),

  // ---- rounding modes on exact numbers ----
  'math::round_dec': safeNative((v, scale, mode) => {
    checkDec(v);
    return okRes(decRescale(v, scale, checkMode(mode)));
  }),
  'math::trunc_dec': safeNative((v) => {
    checkDec(v);
    return okRes(mkDec(v.u / pow10(v.s), 0, v.m));
  }),
  'math::rounding_modes': safeNative(() => ({ $vec: ROUNDING_MODES.slice() })),

  // ---- decimal helpers ----
  'math::decimal_parse': safeNative((s) => okRes(decFromText(s))),
  'math::decimal_format': safeNative((v) => fmtDec(checkDec(v))),
  'math::decimal_scale': safeNative((v) => BigInt(checkDec(v).s)),
  'math::decimal_compare': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y] = alignDec(a, b);
    return x < y ? -1n : x > y ? 1n : 0n;
  }),
  'math::decimal_is_zero': safeNative((v) => checkDec(v).u === 0n),
  'math::decimal_is_negative': safeNative((v) => checkDec(v).u < 0n),
  'math::decimal_rescale': safeNative((v, scale, mode) => {
    checkDec(v);
    return okRes(decRescale(v, scale, checkMode(mode)));
  }),
  'math::decimal_add': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y, s] = alignDec(a, b);
    return mkDec(x + y, s, a.m || b.m);
  }),
  'math::decimal_sub': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y, s] = alignDec(a, b);
    return mkDec(x - y, s, a.m || b.m);
  }),
  // Multiplication and division of exact numbers. Division names its scale and its
  // rounding rule, exactly like the language's div_round.
  'math::decimal_mul': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const s = a.s + b.s;
    if (s > 38) throw new BadArg('std::bad_scale', 'product scale is too large (max 38)');
    return mkDec(a.u * b.u, s, a.m || b.m);
  }),
  'math::decimal_div': safeNative((a, b, scale, mode) => {
    checkDec(a);
    checkDec(b);
    const s = strIndex(scale, 'scale');
    if (s > 38) throw new BadArg('std::bad_scale', 'scale is too large (max 38)');
    checkMode(mode);
    if (b.u === 0n) throw new BadArg('std::div_zero', 'division by zero');
    const u = mRoundDiv(a.u * pow10(b.s + s), b.u * pow10(a.s), mode);
    return okRes(mkDec(u, s, a.m && !b.m));
  }),
  'math::decimal_abs_diff': safeNative((a, b) => {
    checkDec(a);
    checkDec(b);
    const [x, y, s] = alignDec(a, b);
    const d = x - y;
    return mkDec(d < 0n ? -d : d, s, a.m || b.m);
  }),
};

import { VALUE_ONLY } from './value_only.js';
function valueOnly(name, r, where) {
  if (VALUE_ONLY.has(name) && r && r.$e === 'Result' && r.tag === 'Err') {
    const f = r.vals[0].f;
    trap('std', `${name}: ${f.message} (${f.code})`, where);
  }
  return r;
}
export function mathCall(name, args, where) {
  const fn = math[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the binary natives ----
//
// The functions in std/binary.js: immutable byte buffers, hex and base64 written out by
// hand so the answer does not depend on the host's encoder, and fixed-width big-endian
// integers. A bytes value is a Uint8Array, the same shape the interpreter uses.
const bytesOf = (v, what = 'value') => {
  if (!(v instanceof Uint8Array)) throw new BadArg('std::bad_arg', `${what} must be a bytes value`);
  return v;
};

const HEX = '0123456789abcdef';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function hexEncode(b) {
  let out = '';
  for (const x of b) out += HEX[x >> 4] + HEX[x & 15];
  return out;
}

function hexDecode(s) {
  if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = s.replace(/\s+/g, '');
  if (t.length % 2 !== 0) throw new BadArg('binary::bad_hex', 'hex text must have an even number of digits');
  if (/[^0-9a-fA-F]/.test(t)) throw new BadArg('binary::bad_hex', 'hex text has a character that is not a hex digit');
  const out = new Uint8Array(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function base64Encode(b) {
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const b0 = b[i], b1 = i + 1 < b.length ? b[i + 1] : 0, b2 = i + 2 < b.length ? b[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < b.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < b.length ? B64[b2 & 63] : '=';
  }
  return out;
}

function base64Decode(s) {
  if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const t = s.replace(/\s+/g, '');
  if (/[^A-Za-z0-9+/=]/.test(t)) throw new BadArg('binary::bad_base64', 'text has a character that is not base64');
  if (t.length % 4 !== 0) throw new BadArg('binary::bad_base64', 'base64 text must have a length that is a multiple of 4');
  const pad = t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0;
  const body = t.slice(0, t.length - pad);
  if (body.includes('=')) throw new BadArg('binary::bad_base64', 'padding is only allowed at the end');
  const out = new Uint8Array((body.length * 3) >> 2);
  let acc = 0, bits = 0, o = 0;
  for (const ch of body) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new BadArg('binary::bad_base64', 'text has a character that is not base64');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  // A canonical encoding leaves those low bits zero; accepting them would let several
  // different texts decode to the same bytes.
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) {
    throw new BadArg('binary::bad_base64', 'the padding bits are not zero');
  }
  return out;
}

const beBytes = (n, len) => {
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(n & 0xffn); n >>= 8n; }
  return out;
};
const beValue = (b) => b.reduce((acc, x) => (acc << 8n) | BigInt(x), 0n);

const U64_MAX = (1n << 64n) - 1n;
const u64Arg = (v, code = 'std::bad_arg', what = 'value') => {
  if (typeof v !== 'bigint') throw new BadArg(code, `${what} must be an integer`);
  if (v < 0n || v > U64_MAX) throw new BadArg('std::range', `${what} must be in 0..2^64-1`);
  return v;
};

// The comparison itself: same length, then every byte, with no early exit.
function ctEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

const bin = {
  'binary::len': safeNative((b) => BigInt(bytesOf(b).length)),
  'binary::get': safeNative((b, i) => {
    const buf = bytesOf(b);
    const at = strIndex(i);
    if (at >= buf.length) throw new BadArg('std::out_of_range', `index ${at} is out of range for length ${buf.length}`);
    return okRes(BigInt(buf[at]));
  }),
  'binary::slice': safeNative((b, start, end) => {
    const buf = bytesOf(b);
    const lo = strIndex(start, 'start');
    const hi = strIndex(end, 'end');
    if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
    if (hi > buf.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the buffer (${buf.length})`);
    return okRes(buf.slice(lo, hi));
  }),
  'binary::concat': safeNative((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    const out = new Uint8Array(x.length + y.length);
    out.set(x, 0);
    out.set(y, x.length);
    return out;
  }),
  'binary::repeat': safeNative((b, n) => {
    const buf = bytesOf(b);
    const k = strIndex(n, 'count');
    if (buf.length * k > 1 << 24) throw new BadArg('std::out_of_range', 'the repeated buffer would be too large');
    const out = new Uint8Array(buf.length * k);
    for (let i = 0; i < k; i++) out.set(buf, i * buf.length);
    return out;
  }),
  'binary::zero': safeNative((n) => new Uint8Array(strIndex(n, 'length'))),
  'binary::copy': safeNative((b) => bytesOf(b).slice()),
  'binary::from_utf8': safeNative((s) => {
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    // TextEncoder turns an unpaired surrogate into U+FFFD without saying so, so the
    // check happens here: text that is not UTF-8 encodable is an error.
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = s.charCodeAt(i + 1);
        if (!(d >= 0xdc00 && d <= 0xdfff)) throw new BadArg('binary::bad_utf8', 'text contains an unpaired surrogate');
        i++;
      } else if (c >= 0xdc00 && c <= 0xdfff) {
        throw new BadArg('binary::bad_utf8', 'text contains an unpaired surrogate');
      }
    }
    return new TextEncoder().encode(s);
  }),
  // Strict UTF-8: a byte sequence that is not valid UTF-8 is an error, not U+FFFD.
  'binary::to_utf8': safeNative((b) => {
    const buf = bytesOf(b);
    // A NUL is valid UTF-8, so the decoder accepts it: the check the decoder cannot make.
    if (buf.includes(0)) nulRefusal('binary::to_utf8', 'keep the value as bytes, which is the type that holds one');
    try {
      return okRes(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf));
    } catch {
      throw new BadArg('binary::bad_utf8', 'the bytes are not valid UTF-8');
    }
  }),
  'binary::hex_encode': safeNative((b) => hexEncode(bytesOf(b))),
  'binary::hex_decode': safeNative((s) => okRes(hexDecode(s))),
  'binary::base64_encode': safeNative((b) => base64Encode(bytesOf(b))),
  'binary::base64_decode': safeNative((s) => okRes(base64Decode(s))),
  'binary::xor': safeNative((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    if (x.length !== y.length) throw new BadArg('binary::length', `cannot xor ${x.length} and ${y.length} bytes`);
    const out = new Uint8Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = x[i] ^ y[i];
    return okRes(out);
  }),
  'binary::compare': safeNative((a, b) => {
    const x = bytesOf(a, 'a'), y = bytesOf(b, 'b');
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1n : 1n;
    return x.length === y.length ? 0n : x.length < y.length ? -1n : 1n;
  }),
  'binary::equal_ct': safeNative((a, b) => ctEqual(bytesOf(a, 'a'), bytesOf(b, 'b'))),
  'binary::u8': safeNative((v) => {
    const x = numArg(v);
    if (x < 0n || x > 255n) throw new BadArg('std::range', 'value does not fit in uint8');
    return new Uint8Array([Number(x)]);
  }),
  'binary::u32_be': safeNative((v) => {
    const x = numArg(v);
    if (x < 0n || x > 0xffffffffn) throw new BadArg('std::range', 'value does not fit in uint32');
    return beBytes(x, 4);
  }),
  'binary::u32_from_be': safeNative((b) => {
    const buf = bytesOf(b);
    if (buf.length !== 4) throw new BadArg('binary::length', 'u32_from_be needs exactly 4 bytes');
    return okRes(beValue(buf));
  }),
  'binary::u64_be': safeNative((v) => {
    // The full uint64 range, matching u64_from_be; a negative argument is refused.
    return beBytes(u64Arg(v), 8);
  }),
  'binary::u64_from_be': safeNative((b) => {
    const buf = bytesOf(b);
    if (buf.length !== 8) throw new BadArg('binary::length', 'u64_from_be needs exactly 8 bytes');
    return okRes(beValue(buf));
  }),
};

export function binCall(name, args, where) {
  const fn = bin[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the json natives ----
//
// The functions in std/json.js: strict RFC 8259 parsing and printing, with a tagged tree
// as the value so a program can match on it:
//
//   enum JsonValue { Null, Bool(bool), Int(int64), Float(float64), Str(string),
//                    Arr(JsonArray), Obj(JsonObject) }
//
// Parsing is strict: no comments, no trailing commas, no NaN or Infinity, no single
// quotes, no duplicate keys, and an integer outside int64 is an error rather than a
// silent rounding.
const JSON_MAX_DEPTH = 200;

const J = {
  null: () => ({ $e: 'JsonValue', tag: 'Null', vals: [] }),
  bool: (b) => ({ $e: 'JsonValue', tag: 'Bool', vals: [b] }),
  int: (i) => ({ $e: 'JsonValue', tag: 'Int', vals: [i] }),
  // A Float keeps the number's exact source text as a second, hidden value so a decimal
  // survives a parse and a print. Matching `Float(x)` still sees only the float64.
  float: (f, raw) => ({ $e: 'JsonValue', tag: 'Float', vals: raw === undefined ? [f] : [f, raw] }),
  str: (s) => ({ $e: 'JsonValue', tag: 'Str', vals: [s] }),
  arr: (items) => ({ $e: 'JsonValue', tag: 'Arr', vals: [{ $s: 'JsonArray', f: { items: { $vec: items } } }] }),
  obj: (keys, vals) => ({ $e: 'JsonValue', tag: 'Obj', vals: [{ $s: 'JsonObject', f: { keys: { $vec: keys }, vals: { $vec: vals } } }] }),
};

class JsonFail extends Error {
  constructor(message, at) {
    super(`${message} at offset ${at}`);
    this.at = at;
  }
}

function jsonParse(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  let i = 0;
  const n = text.length;
  const fail = (msg) => { throw new JsonFail(msg, i); };

  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++; };

  function value(depth) {
    if (depth > JSON_MAX_DEPTH) fail('document is nested too deeply');
    ws();
    if (i >= n) fail('unexpected end of input');
    const c = text[i];
    if (c === '{') return object(depth);
    if (c === '[') return array(depth);
    if (c === '"') return J.str(string());
    if (c === 't') { literal('true'); return J.bool(true); }
    if (c === 'f') { literal('false'); return J.bool(false); }
    if (c === 'n') { literal('null'); return J.null(); }
    if (c === '-' || (c >= '0' && c <= '9')) return number();
    fail(`unexpected character ${JSON.stringify(c)}`);
  }

  function literal(word) {
    if (text.startsWith(word, i)) { i += word.length; return; }
    fail(`expected "${word}"`);
  }

  function object(depth) {
    i++; // {
    const keys = [], vals = [];
    const seen = new Set();
    ws();
    if (text[i] === '}') { i++; return J.obj(keys, vals); }
    for (;;) {
      ws();
      if (text[i] !== '"') fail('expected a string key');
      const k = string();
      if (seen.has(k)) fail(`duplicate key ${JSON.stringify(k)}`);
      seen.add(k);
      ws();
      if (text[i] !== ':') fail('expected ":"');
      i++;
      keys.push(k);
      vals.push(value(depth + 1));
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === '}') { i++; return J.obj(keys, vals); }
      fail('expected "," or "}"');
    }
  }

  function array(depth) {
    i++; // [
    const items = [];
    ws();
    if (text[i] === ']') { i++; return J.arr(items); }
    for (;;) {
      items.push(value(depth + 1));
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ']') { i++; return J.arr(items); }
      fail('expected "," or "]"');
    }
  }

  function string() {
    i++; // opening quote
    let out = '';
    for (;;) {
      if (i >= n) fail('unterminated string');
      const c = text[i];
      if (c === '"') { i++; return out; }
      if (c === '\\') {
        i++;
        const e = text[i];
        if (e === undefined) fail('unterminated escape');
        if (e === '"' || e === '\\' || e === '/') { out += e; i++; continue; }
        if (e === 'b') { out += '\b'; i++; continue; }
        if (e === 'f') { out += '\f'; i++; continue; }
        if (e === 'n') { out += '\n'; i++; continue; }
        if (e === 'r') { out += '\r'; i++; continue; }
        if (e === 't') { out += '\t'; i++; continue; }
        if (e === 'u') {
          const hex = text.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('bad \\u escape');
          out += String.fromCharCode(parseInt(hex, 16));
          i += 5;
          continue;
        }
        fail(`unknown escape \\${e}`);
      }
      if (c.charCodeAt(0) < 0x20) fail('raw control character in string');
      out += c;
      i++;
    }
  }

  function number() {
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else if (text[i] >= '1' && text[i] <= '9') { while (text[i] >= '0' && text[i] <= '9') i++; }
    else fail('bad number');
    let isFloat = false;
    if (text[i] === '.') {
      isFloat = true; i++;
      if (!(text[i] >= '0' && text[i] <= '9')) fail('a fraction needs digits after "."');
      while (text[i] >= '0' && text[i] <= '9') i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      isFloat = true; i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (!(text[i] >= '0' && text[i] <= '9')) fail('an exponent needs digits');
      while (text[i] >= '0' && text[i] <= '9') i++;
    }
    const raw = text.slice(start, i);
    if (isFloat) {
      const f = Number(raw);
      if (!Number.isFinite(f)) fail('number is not finite');
      return J.float(f, keepRaw(raw, f) ? raw : undefined);
    }
    const v = BigInt(raw);
    if (v < I64_MIN || v > I64_MAX) fail('integer does not fit in int64');
    return J.int(v);
  }

  const out = value(0);
  ws();
  if (i !== n) fail('trailing content after the document');
  return out;
}

// ---------------------------------------------------------------- printing

const JSON_ESCAPES = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

function jsonQuote(s) {
  let out = '"';
  for (const ch of s) {
    if (JSON_ESCAPES[ch]) { out += JSON_ESCAPES[ch]; continue; }
    const cp = ch.codePointAt(0);
    if (cp < 0x20) { out += '\\u' + cp.toString(16).padStart(4, '0'); continue; }
    if (cp >= 0xd800 && cp <= 0xdfff) { out += '\\u' + cp.toString(16).padStart(4, '0'); continue; }
    out += ch;
  }
  return out + '"';
}

function jsonWrite(v, pretty, indent, depth) {
  const pad = pretty ? ' '.repeat(indent * depth) : '';
  const padIn = pretty ? ' '.repeat(indent * (depth + 1)) : '';
  const nl = pretty ? '\n' : '';
  const colon = pretty ? ': ' : ':';
  switch (v.tag) {
    case 'Null': return 'null';
    case 'Bool': return v.vals[0] ? 'true' : 'false';
    case 'Int': return v.vals[0].toString();
    case 'Float': {
      const f = v.vals[0];
      if (!Number.isFinite(f)) throw new BadArg('json::bad_float', 'a JSON float must be finite');
      if (typeof v.vals[1] === 'string') return v.vals[1];
      // String(f) is already valid JSON for every finite double. The ".0" only
      // keeps an integral float a float on the way back, so it is added only to
      // a plain decimal form: "1e+21" must stay "1e+21", not "1e+21.0".
      const text = String(f);
      return /[.eE]/.test(text) ? text : `${text}.0`;
    }
    case 'Str': return jsonQuote(v.vals[0]);
    case 'Arr': {
      const items = v.vals[0].f.items.$vec;
      if (!items.length) return '[]';
      const body = items.map((x) => padIn + jsonWrite(x, pretty, indent, depth + 1)).join(',' + nl);
      return `[${nl}${body}${nl}${pad}]`;
    }
    case 'Obj': {
      const keys = v.vals[0].f.keys.$vec, vals = v.vals[0].f.vals.$vec;
      if (!keys.length) return '{}';
      const body = keys.map((k, i2) => `${padIn}${jsonQuote(k)}${colon}${jsonWrite(vals[i2], pretty, indent, depth + 1)}`).join(',' + nl);
      return `{${nl}${body}${nl}${pad}}`;
    }
    default:
      throw new BadArg('json::bad_value', `not a JsonValue: tag ${String(v && v.tag)}`);
  }
}

const isJsonValue = (v) => !!v && typeof v === 'object' && v.$e === 'JsonValue';


// A JSON number's text as an exact decimal: "79.93", "-0.50", "1.5e2" and "3E-2" all work.
// A result with more than 38 fractional digits is an error, never a rounding.
function jsonNumToDec(raw) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!m) throw new BadArg('json::bad_value', `"${raw}" is not a JSON number`);
  const frac = m[3] || '';
  let scale = frac.length - Number(m[4] || 0);
  let digits = m[2] + frac;
  if (scale < 0) { digits += '0'.repeat(-scale); scale = 0; }
  if (scale > 38) throw new BadArg('json::bad_decimal', 'the number has more than 38 fractional digits');
  if (digits.length > 200) throw new BadArg('json::bad_decimal', 'the number has too many digits');
  const u = BigInt(digits);
  return { d: true, u: m[1] === '-' ? -u : u, s: scale, m: false };
}

// The source text is kept only when the float64 alone would lose something: a trailing zero
// ("79.50") or digits a double cannot hold. A plain "1.5e3" prints as before.
function keepRaw(raw, f) {
  // Fast path: when the double prints back to the exact source text, nothing
  // would be lost, so the exact decimal comparison is skipped.
  if (String(f) === raw) return false;
  try {
    const a = jsonNumToDec(raw);
    const b = jsonNumToDec(String(f));
    return a.u !== b.u || a.s !== b.s;
  } catch { return true; }
}

function checkJsonValue(v) {
  if (!isJsonValue(v)) throw new BadArg('json::bad_value', 'expected a JsonValue');
  return v;
}

const jsonKind = (v) => {
  switch (checkJsonValue(v).tag) {
    case 'Null': return 'null';
    case 'Bool': return 'bool';
    case 'Int': return 'int';
    case 'Float': return 'float';
    case 'Str': return 'string';
    case 'Arr': return 'array';
    case 'Obj': return 'object';
    default: throw new BadArg('json::bad_value', `unknown JsonValue tag ${v.tag}`);
  }
};

const expectJson = (v, tag, what) => {
  checkJsonValue(v);
  if (v.tag !== tag) throw new BadArg('json::wrong_type', `expected ${what}, found ${jsonKind(v)}`);
  return v.vals[0];
};

const json = {
  'json::parse': safeNative((s) => {
    try {
      return okRes(jsonParse(s));
    } catch (e) {
      // A syntax error is a bad argument, not a bug in the library.
      if (e instanceof JsonFail) throw new BadArg('json::bad_value', e.message);
      throw e;
    }
  }),
  'json::stringify': safeNative((v) => okRes(jsonWrite(checkJsonValue(v), false, 0, 0))),
  'json::stringify_pretty': safeNative((v, indent) => {
    const n = strIndex(indent, 'indent'); // strIndex already refuses a negative
    if (n > 8) throw new BadArg('std::bad_arg', 'indent must be 0..8');
    return okRes(jsonWrite(checkJsonValue(v), true, n, 0));
  }),
  'json::kind': safeNative((v) => jsonKind(v)),

  'json::null': safeNative(() => J.null()),
  'json::bool': safeNative((b) => {
    if (typeof b !== 'boolean') throw new BadArg('std::bad_arg', 'value must be a bool');
    return J.bool(b);
  }),
  'json::int': safeNative((v) => J.int(numArg(v))),
  'json::float': safeNative((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadArg('std::bad_arg', 'value must be a finite float64');
    return J.float(v);
  }),
  'json::decimal': safeNative((d) => {
    const text = fmtDec(checkDec(d));
    return J.float(Number(text), text);
  }),
  'json::str': safeNative((s) => {
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    return J.str(s);
  }),
  'json::arr': safeNative((items) => {
    const list = items && items.$vec ? items.$vec : Array.isArray(items) ? items : null;
    if (!list) throw new BadArg('std::bad_arg', 'json::arr needs a Vec<JsonValue>');
    list.forEach(checkJsonValue);
    return J.arr(list.slice());
  }),
  'json::obj': safeNative((keys, vals) => {
    const ks = keys && keys.$vec ? keys.$vec : null;
    const vs = vals && vals.$vec ? vals.$vec : null;
    if (!ks || !vs) throw new BadArg('std::bad_arg', 'json::obj needs two Vec values');
    if (ks.length !== vs.length) throw new BadArg('json::bad_value', 'keys and values have different lengths');
    const seen = new Set();
    ks.forEach((k) => {
      if (typeof k !== 'string') throw new BadArg('std::bad_arg', 'object keys must be strings');
      if (seen.has(k)) throw new BadArg('json::bad_value', `duplicate key ${JSON.stringify(k)}`);
      seen.add(k);
    });
    vs.forEach(checkJsonValue);
    return J.obj(ks.slice(), vs.slice());
  }),

  'json::as_int': safeNative((v) => okRes(expectJson(v, 'Int', 'an integer'))),
  'json::as_float': safeNative((v) => {
    checkJsonValue(v);
    if (v.tag === 'Float') return okRes(v.vals[0]);
    if (v.tag === 'Int') return okRes(Number(v.vals[0]));
    throw new BadArg('json::wrong_type', `expected a number, found ${jsonKind(v)}`);
  }),
  'json::as_decimal': safeNative((v) => {
    checkJsonValue(v);
    if (v.tag === 'Int') return okRes({ d: true, u: v.vals[0], s: 0, m: false });
    if (v.tag === 'Float') return okRes(jsonNumToDec(typeof v.vals[1] === 'string' ? v.vals[1] : String(v.vals[0])));
    throw new BadArg('json::wrong_type', `expected a number, found ${jsonKind(v)}`);
  }),
  'json::as_string': safeNative((v) => okRes(expectJson(v, 'Str', 'a string'))),
  'json::as_bool': safeNative((v) => okRes(expectJson(v, 'Bool', 'a bool'))),
  'json::array_len': safeNative((v) => {
    const a = expectJson(v, 'Arr', 'an array');
    return okRes(BigInt(a.f.items.$vec.length));
  }),
  'json::object_len': safeNative((v) => {
    const o = expectJson(v, 'Obj', 'an object');
    return okRes(BigInt(o.f.keys.$vec.length));
  }),
  'json::object_keys': safeNative((v) => {
    const o = expectJson(v, 'Obj', 'an object');
    return okRes({ $vec: o.f.keys.$vec.slice() });
  }),
  'json::get': safeNative((v, key) => {
    const o = expectJson(v, 'Obj', 'an object');
    if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'key must be a string');
    const at = o.f.keys.$vec.indexOf(key);
    return at < 0 ? null : o.f.vals.$vec[at];
  }),
  'json::at': safeNative((v, i) => {
    const a = expectJson(v, 'Arr', 'an array');
    const at = strIndex(i);
    const items = a.f.items.$vec;
    return at >= items.length ? null : items[at];
  }),
  'json::is_null': safeNative((v) => checkJsonValue(v).tag === 'Null'),
};

export function jsonCall(name, args, where) {
  const fn = json[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the io and filesystem natives ----
//
// std/io.js and std/filesystem.js, against the host's own streams and filesystem. There is
// no registry here, so there is no filesystem root: paths are relative to the working
// directory, exactly as `ruu run` behaves with no root set.
const writeOut = (s) => { if (globalThis.ruuHost) globalThis.ruuHost.out(s); else process.stdout.write(s); };
const writeErr = (s) => { if (globalThis.ruuHost) globalThis.ruuHost.err(s); else process.stderr.write(s); };

// Stdin is read once and then handed out: a line at a time, or all that is left.
const stdinState = { text: null, at: 0 };
const stdinAll = () => {
  if (stdinState.text === null) {
    try {
      stdinState.text = globalThis.ruuHost ? String(globalThis.ruuHost.stdin ?? '') : readFileSync(0, 'utf8');
    } catch {
      stdinState.text = '';
    }
  }
  return stdinState.text;
};
const stdinLine = () => {
  const text = stdinAll();
  if (stdinState.at >= text.length) return null;
  const nl = text.indexOf('\n', stdinState.at);
  const end = nl < 0 ? text.length : nl + 1;
  const line = text.slice(stdinState.at, end);
  stdinState.at = end;
  return line;
};

const ioText = (v, what) => {
  if (typeof v !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return v;
};

const checkPath = (p, what = 'path') => {
  if (typeof p !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  if (p.length === 0) throw new BadArg('fs::bad_path', 'path is empty');
  if (p.includes('\0')) throw new BadArg('fs::bad_path', 'path contains a NUL byte');
  return p;
};

// fs:: is confined to one directory tree, exactly as `ruu run` confines it: the directory of
// the source program is baked into the artifact at build time. `..` can never climb out and an
// absolute path outside the root is refused, so a compiled program has the same filesystem
// sandbox the interpreter gives it. `--fs-open` bakes setFsRoot(null).
let fsRoot = null;
export function setFsRoot(root) {
  fsRoot = !IS_NODE || root === null ? null : resolve(process.env.RUU_FS_ROOT || root || process.cwd());
}

// Symlinks: the textual check above cannot see them. Resolve the nearest existing ancestor
// of the path (and of the root) and require the real location to stay inside the real root.
// A dangling symlink counts as an escape. (A race between check and use is not closed.)
const realInsideRoot = (abs, root) => {
  const real = (p) => {
    const rest = [];
    let cur = p;
    for (;;) {
      try { return join(realpathSync(cur), ...rest.reverse()); } catch (e) {
        if (e && e.code === 'ELOOP') {
          throw new BadArg('fs::io', `too many links while resolving: ${p} (a cyclic link, or a chain longer than 40)`);
        }
        try { if (lstatSync(cur).isSymbolicLink()) return null; } catch { /* not there */ }
        const d = dirname(cur);
        if (d === cur) return p;
        rest.push(basename(cur));
        cur = d;
      }
    }
  };
  const r = real(root), a = real(abs);
  return r !== null && a !== null && (a === r || a.startsWith(r + sep));
};

const fullPath = (p, what) => {
  const raw = checkPath(p, what);
  if (!fsRoot) return isAbsolute(raw) ? resolve(raw) : resolve(process.cwd(), raw);
  const abs = resolve(fsRoot, raw);
  if ((abs !== fsRoot && !abs.startsWith(fsRoot + sep)) || !realInsideRoot(abs, fsRoot)) {
    throw new BadArg('fs::outside_root', `path escapes the filesystem root: ${raw}`);
  }
  return abs;
};

// The last component as it sits, with the parent confined: reporting a link is not following it,
// so a link whose target is outside the root is still a link here and the refusal belongs to the
// call that follows it.
const finalPath = (p, what) => {
  const raw = checkPath(p, what);
  const cut = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf(sep));
  const name = cut < 0 ? raw : raw.slice(cut + 1);
  if (name === '' || name === '.' || name === '..') return fullPath(raw, what);
  if (cut === 0) return fullPath(raw, what); // an absolute path keeps the whole-path rule
  return resolve(fullPath(cut < 0 ? '.' : raw.slice(0, cut), what), name);
};

const textPath = (p, what) => {
  if (typeof p !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return p;
};

// Where the program is looking: a not-found message names the path the program wrote, and
// without the root the reader cannot tell a missing file from a wrong working directory.
const fsRootNote = () => {
  if (!fsRoot) return '';
  try { return ` (fs:: is rooted at ${fsRoot})`; } catch { return ''; }
};

// A Node error becomes one of the stable fs:: codes the library documents.
const ioErr = (e, path) => {
  const code = e && e.code;
  if (code === 'ENOENT') return ['fs::not_found', `no such file or directory: ${path}${fsRootNote()}`];
  if (code === 'EEXIST') return ['fs::exists', `already exists: ${path}`];
  if (code === 'ENOTDIR') return ['fs::not_a_dir', `not a directory: ${path}`];
  if (code === 'EISDIR' || code === 'ERR_FS_EISDIR') return ['fs::is_dir', `is a directory: ${path}`];
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return ['fs::permission', `permission denied: ${path}`];
  return ['fs::io', `${path}: ${e && e.message ? e.message : String(e)}`];
};

const attempt = (path, fn) => {
  try {
    return okRes(fn());
  } catch (e) {
    if (e instanceof BadArg) throw e;
    const [code, message] = ioErr(e, path);
    throw new BadArg(code, message);
  }
};

// The three yes/no answers: a path that cannot be used at all is simply "not there".
const probe = (p, fn) => {
  try {
    return fn(fullPath(p));
  } catch (e) {
    if (e instanceof BadArg) return false;
    throw e;
  }
};

const ioNatives = {
  'io::print': safeNative((s) => { writeOut(ioText(s, 'value')); }),
  'io::flush': safeNative(() => undefined),
  'io::print_line': safeNative((s) => { writeOut(ioText(s, 'value') + '\n'); }),
  'io::eprint': safeNative((s) => { writeErr(ioText(s, 'value')); }),
  'io::eprint_line': safeNative((s) => { writeErr(ioText(s, 'value') + '\n'); }),
  // Reads one line, without the newline. End of input is Err('io::eof').
  'io::read_line': safeNative(() => {
    const line = stdinLine();
    if (line === null || line === undefined) return errRes('io::eof', 'no more input');
    return okRes(line.endsWith('\n') ? line.slice(0, -1) : line);
  }),
  // Reads everything that is left. End of input is an empty string, not an error.
  'io::read_all': safeNative(() => {
    const text = stdinAll();
    const rest = stdinState.at === 0 ? text : text.slice(stdinState.at);
    stdinState.at = text.length;
    return okRes(rest ?? '');
  }),
};

// The temp directory inside the root, created on first use, with the one condition the doc states:
// a path that exists and is not a directory is fs::not_a_dir, not a place that cannot hold a file.
// One helper for all three temp natives, because three copies of this logic is how the js backend
// came to answer fs::not_found from fs::temp_cleanup on a root that had not used the temp directory
// yet while the interpreter and both native backends answered 0.
const tempDirInsideRoot = () => {
  const dir = fullPath('.ruu-tmp');
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    if (!e || e.code !== 'EEXIST') throw e;
  }
  const st = lstatSync(dir);
  if (!st.isDirectory()) {
    const e = new Error('the temp path exists and is not a directory: .ruu-tmp');
    e.code = 'ENOTDIR';
    throw e;
  }
  return dir;
};

const fsNatives = {
  'fs::read_text': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => {
      const bytes = readFileSync(path);
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new BadArg('fs::not_utf8', `file is not valid UTF-8: ${p}`);
      }
      if (bytes.includes(0)) nulRefusal('fs::read_text', 'read the file with fs::read_bytes');
      return text;
    });
  }),
  'fs::read_bytes': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => new Uint8Array(readFileSync(path)));
  }),
  // A short read at the end of the file is not an error, and
  // the length is bounded so a wrong size cannot ask for an unbounded allocation.
  'fs::read_range': safeNative((p, off, len) => {
    const path = fullPath(p);
    const o = BigInt(off);
    const n = BigInt(len);
    if (o < 0n) throw new BadArg('std::bad_arg', 'offset must not be negative');
    if (n < 0n) throw new BadArg('std::bad_arg', 'len must not be negative');
    if (n > 67108864n) throw new BadArg('std::bad_arg', 'len must be at most 67108864 bytes');
    if (o > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadArg('std::bad_arg', 'offset is too large');
    const start = Number(o);
    const want = Number(n);
    return attempt(p, () => {
      const fd = openSync(path, 'r');
      try {
        const buf = Buffer.allocUnsafe(want);
        let got = 0;
        while (got < want) {
          const r = readSync(fd, buf, got, want - got, start + got);
          if (r === 0) break;
          got += r;
        }
        return new Uint8Array(buf.subarray(0, got));
      } finally {
        closeSync(fd);
      }
    });
  }),
  'fs::write_text': safeNative((p, s) => {
    const path = fullPath(p);
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    return attempt(p, () => { writeFileSync(path, s, 'utf8'); return undefined; });
  }),
  'fs::write_bytes': safeNative((p, b) => {
    const path = fullPath(p);
    if (!(b instanceof Uint8Array)) throw new BadArg('std::bad_arg', 'bytes must be a bytes value');
    return attempt(p, () => { writeFileSync(path, b); return undefined; });
  }),
  'fs::append_text': safeNative((p, s) => {
    const path = fullPath(p);
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    return attempt(p, () => { appendFileSync(path, s, 'utf8'); return undefined; });
  }),
  'fs::exists': safeNative((p) => probe(p, (path) => existsSync(path))),
  'fs::is_file': safeNative((p) => probe(p, (path) => {
    try { return statSync(path).isFile(); } catch { return false; }
  })),
  'fs::is_dir': safeNative((p) => probe(p, (path) => {
    try { return statSync(path).isDirectory(); } catch { return false; }
  })),
  'fs::size': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => BigInt(statSync(path).size));
  }),
  'fs::list_dir': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => {
      const names = readdirSync(path, { withFileTypes: true }).map((d) => d.name);
      names.sort();
      return { $vec: names };
    });
  }),
  // The parent is confined, the last component is not resolved through: a link is reported as a
  // link even when its target is outside the root, and the refusal belongs to the call that
  // follows it (std/filesystem.js has the same helper).
  'fs::entry_kind': safeNative((p) => {
    const path = finalPath(p);
    return attempt(p, () => {
      const st = lstatSync(path);
      if (st.isSymbolicLink()) return 'link';
      if (st.isDirectory()) return 'dir';
      if (st.isFile()) return 'file';
      return 'other';
    });
  }),
  'fs::read_link': safeNative((p) => {
    const path = finalPath(p);
    return attempt(p, () => readlinkSync(path));
  }),
  // Inside the root, for the reason std/filesystem.js gives: one rule, no capability.
  'fs::temp_dir': safeNative(() => attempt('.ruu-tmp', () => tempDirInsideRoot())),
  'fs::temp_file': safeNative((prefix) => {
    if (typeof prefix !== 'string') throw new BadArg('std::bad_arg', 'prefix must be a string');
    if (prefix.length === 0) throw new BadArg('std::bad_arg', 'prefix must not be empty');
    if (prefix === '.' || prefix === '..' || prefix.includes('/') || prefix.includes('\\') || prefix.includes('\0')) {
      throw new BadArg('std::bad_arg', 'prefix must be a plain file name, with no slash');
    }
    return attempt(prefix, () => {
      const dir = tempDirInsideRoot();
      for (let n = 0; n < 1000; n++) {
        const cand = `${dir}/${prefix}-${n}.tmp`;
        try {
          writeFileSync(cand, '', { flag: 'wx' });
          return cand;
        } catch (e) {
          if (!e || e.code !== 'EEXIST') throw e;
        }
      }
      throw new Error('no free temp name for this prefix');
    });
  }),
  // Files and links only, for the reason std/filesystem.js gives: the helper removes what it made.
  // It goes through the temp directory helper, so a root that has not used the temp directory yet
  // answers 0 rather than fs::not_found: three backends already did, and a cleanup that answers a
  // different thing on the fourth is the defect the differential sweep found.
  'fs::temp_cleanup': safeNative(() => attempt('.ruu-tmp', () => {
    const dir = tempDirInsideRoot();
    let removed = 0;
    for (const name of readdirSync(dir)) {
      const p = `${dir}/${name}`;
      if (lstatSync(p).isDirectory()) continue;
      rmSync(p);
      removed += 1;
    }
    return BigInt(removed);
  })),
  'fs::create_dir': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => { mkdirSync(path); return undefined; });
  }),
  'fs::create_dir_all': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => { mkdirSync(path, { recursive: true }); return undefined; });
  }),
  'fs::remove_file': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => { rmSync(path); return undefined; });
  }),
  'fs::remove_dir': safeNative((p) => {
    const path = fullPath(p);
    return attempt(p, () => { rmdirSync(path); return undefined; });
  }),
  'fs::rename': safeNative((from, to) => {
    const a = fullPath(from, 'from');
    const b = fullPath(to, 'to');
    return attempt(`${from} -> ${to}`, () => { renameSync(a, b); return undefined; });
  }),
  'fs::join': safeNative((a, b) => join(textPath(a, 'a'), textPath(b, 'b'))),
  'fs::basename': safeNative((p) => basename(textPath(p))),
  'fs::dirname': safeNative((p) => dirname(textPath(p))),
};

// ---- the net natives ----
//
// std/network.js is the reference: an http:// client, default deny. net:: reaches only the hosts
// the build named with --net-allow (setNetAllow), speaks HTTP/1.0 and refuses https by name. The
// socket work runs in a short-lived child node process, so the call stays synchronous.
let netAllow = [];
export function setNetAllow(hosts) { netAllow = Array.isArray(hosts) ? hosts.map((h) => String(h).toLowerCase()) : []; }
const NET_TIMEOUT_MS = 10000; // the documented default for the plain three (std/network.js)
const NET_TIMEOUT_MAX_MS = 600000;
const NET_MAX_REPLY = 16 * 1024 * 1024;
// Same rule as std/network.js: a wait is a whole number of milliseconds in 1..600000, and anything
// else is a bad argument rather than a silent fall back to the default.
const netCheckTimeout = (ms) => {
  // Ruu's int64 arrives here as a BigInt; anything else has to be a whole number already.
  const v = typeof ms === 'bigint' ? Number(ms) : ms;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > NET_TIMEOUT_MAX_MS) {
    throw new BadArg('std::bad_arg', `the timeout must be a whole number of milliseconds from 1 to ${NET_TIMEOUT_MAX_MS}`);
  }
  return v;
};
const netHelper = (ms) => `
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const [host, port, scheme] = process.argv.slice(1);
const chunks = [];
let size = 0;
const done = (code) => { process.stdout.write(Buffer.concat(chunks), () => process.exit(code)); };
const req = fs.readFileSync(0);
const https = scheme === 'https';
const opts = { host, port: Number(port) };
if (https) {
  opts.servername = host;
  const caDir = process.env.RUU_TLS_CA_DIR;
  if (caDir) {
    let ca = [];
    try { ca = fs.readdirSync(caDir).filter((f) => /\\.pem$/i.test(f)).map((f) => fs.readFileSync(caDir + '/' + f)); } catch { ca = []; }
    if (ca.length) opts.ca = ca;
  }
  opts.rejectUnauthorized = true;
}
const s = https ? tls.connect(opts) : net.connect(opts);
s.setTimeout(${ms});
setTimeout(() => { s.destroy(); process.exit(3); }, ${ms});
const go = () => s.write(req);
// A certificate problem and a failed handshake are told apart here, because the native backend
// can tell them apart and one failure should read the same on every backend.
const certErr = (e) => {
  const c = (e && e.code) || '';
  return c === 'ERR_TLS_CERT_ALTNAME_INVALID' || c === 'HOSTNAME_MISMATCH'
    || c === 'DEPTH_ZERO_SELF_SIGNED_CERT' || c === 'SELF_SIGNED_CERT_IN_CHAIN'
    || c === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || c === 'UNABLE_TO_GET_ISSUER_CERT'
    || c === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || c.startsWith('CERT_')
    || c.startsWith('ERR_TLS_CERT');
};
if (https) { s.on('secureConnect', go); s.on('error', (e) => process.exit(certErr(e) ? 5 : 6)); }
else { s.on('connect', go); s.on('error', () => process.exit(2)); }
s.on('data', (d) => { size += d.length; if (size > ${NET_MAX_REPLY}) { s.destroy(); process.exit(4); } chunks.push(d); });
s.on('end', () => done(0));
s.on('timeout', () => { s.destroy(); process.exit(3); });
`;
const netParseUrl = (url) => {
  if (typeof url !== 'string') throw new BadArg('std::bad_arg', 'url must be a string');
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^#]*)/.exec(url);
  if (!m) throw new BadArg('net::bad_url', 'the url must look like http://host[:port]/path');
  const scheme = m[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') throw new BadArg('net::unsupported_scheme', `the scheme '${scheme}' is not supported, only http and https`);
  const hp = /^([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(m[2]);
  if (!hp) throw new BadArg('net::bad_url', 'the host must be a name or an IPv4 address with an optional port');
  const port = hp[2] === undefined ? (scheme === 'https' ? 443 : 80) : Number(hp[2]);
  if (port < 1 || port > 65535) throw new BadArg('net::bad_url', 'the port must be 1..65535');
  let path = m[3] === '' ? '/' : m[3];
  if (path[0] === '?') path = '/' + path;
  if (/[\u0000-\u0020\u007f-\uffff]/.test(path)) throw new BadArg('net::bad_url', 'the path contains a space, control or non-ASCII character');
  return { host: hp[1].toLowerCase(), port, path, scheme };
};
const netParseReply = (buf) => {
  const at = buf.indexOf('\r\n\r\n');
  if (at < 0) throw new BadArg('net::protocol', 'the reply is not an HTTP response');
  const line = buf.subarray(0, buf.indexOf('\r\n')).toString('latin1');
  const m = /^HTTP\/1\.[01] ([0-9]{3})(?: |$)/.exec(line);
  if (!m) throw new BadArg('net::protocol', 'the reply is not an HTTP response');
  const code = Number(m[1]);
  if (code < 200 || code > 299) throw new BadArg('net::status', `HTTP ${code}`);
  // The body is read to connection close, so a chunked reply would leak its framing into
  // the body. Refuse it instead of returning wrong bytes.
  const headers = buf.subarray(0, at).toString('latin1').toLowerCase();
  if (/^transfer-encoding:[^\r\n]*chunked/m.test(headers)) throw new BadArg('net::protocol', 'the reply uses chunked transfer-encoding, which this client does not support');
  const body = buf.subarray(at + 4);
  // Two refusals, not one: a NUL is valid UTF-8, so the code for invalid UTF-8 is the wrong thing
  // to say about a body that holds one.
  if (body.includes(0)) nulRefusal('net reply body', 'read the reply with net::_fetch_raw, which hands back bytes');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(body); } catch { throw new BadArg('net::not_utf8', 'the body is not valid UTF-8 text'); }
};
// The transport, and nothing more: the reply bytes exactly as they arrived, status line and
// headers included, with no judgement about the status, the framing or the encoding. netCallRaw
// below adds the checks the string api promises; net::_fetch_raw hands the same bytes to
// compiler/stdruu/http.ruu, so the reply is read in one place instead of once per backend.
const netFetchRaw = (method, url, body, ms) => {
  if (!IS_NODE) throw new BadArg('net::unsupported_backend', 'net is not available in the browser build');
  const wait = netCheckTimeout(ms === undefined ? NET_TIMEOUT_MS : ms);
  const u = netParseUrl(url);
  if (!netAllow.includes(u.host)) throw new BadArg('net::denied', `host not allowed: ${u.host} (allow it with --net-allow=${u.host})`);
  const hostHeader = u.port === (u.scheme === 'https' ? 443 : 80) ? u.host : `${u.host}:${u.port}`;
  let head = `${method} ${u.path} HTTP/1.0\r\nHost: ${hostHeader}\r\nUser-Agent: ruu\r\nConnection: close\r\n`;
  const b = body === null ? Buffer.alloc(0) : Buffer.from(body, 'utf8');
  if (body !== null) head += `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${b.length}\r\n`;
  const r = hostCp.spawnSync(process.execPath, ['-e', netHelper(wait), u.host, String(u.port), u.scheme], {
    // The child holds the wait on the socket; this outer cap only catches a child that never gets
    // that far, so it sits above the wait rather than at it.
    input: Buffer.concat([Buffer.from(head + '\r\n', 'latin1'), b]), maxBuffer: NET_MAX_REPLY + 4096, timeout: wait + 5000,
  });
  if (r.error || r.status === 2 || r.status === null) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  if (r.status === 3) throw new BadArg('std::timeout', `no complete response within ${wait} ms`);
  if (r.status === 5) throw new BadArg('net::tls', `the certificate for ${u.host}:${u.port} was rejected`);
  if (r.status === 6) throw new BadArg('net::tls', `the TLS handshake with ${u.host}:${u.port} failed`);
  if (r.status === 4) throw new BadArg('net::too_large', 'the reply is over 16 MiB');
  if (r.status !== 0) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  return r.stdout;
};
const netCallRaw = (method, url, body, ms) => netParseReply(netFetchRaw(method, url, body, ms));
const netNatives = {
  'net::http_get': safeNative((url) => okRes(netCallRaw('GET', url, null, NET_TIMEOUT_MS))),
  'net::http_get_ms': safeNative((url, ms) => okRes(netCallRaw('GET', url, null, netCheckTimeout(ms)))),
  'net::https_get': safeNative((url) => okRes(netCallRaw('GET', url, null, NET_TIMEOUT_MS))),
  'net::https_get_ms': safeNative((url, ms) => okRes(netCallRaw('GET', url, null, netCheckTimeout(ms)))),
  'net::http_post': safeNative((url, body) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    return okRes(netCallRaw('POST', url, body, NET_TIMEOUT_MS));
  }),
  'net::http_post_ms': safeNative((url, body, ms) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    return okRes(netCallRaw('POST', url, body, netCheckTimeout(ms)));
  }),
  // Internal to compiler/stdruu/http.ruu, not part of the public surface: the raw reply, read by
  // the module instead of here.
  'net::_fetch_raw': safeNative((method, url, body, ms) => {
    if (typeof method !== 'string' || typeof body !== 'string') throw new BadArg('std::bad_arg', 'the method and the body must be strings');
    if (method !== 'GET' && method !== 'POST') throw new BadArg('std::bad_arg', 'the method must be GET or POST');
    return okRes(new Uint8Array(netFetchRaw(method, url, method === 'GET' ? null : body, netCheckTimeout(ms))));
  }),
  // Interactive sockets and DNS are native-only (llvm, including android): the js backend
  // has only the one-shot http above.
  'net::dns_resolve': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::dns_resolve needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::tcp_connect': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::tcp_connect needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::tcp_send': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::tcp_send needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::tcp_recv': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::tcp_recv needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::tcp_close': () => 0,
  'net::ws_connect': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::ws_connect needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::ws_send_text': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::ws_send_text needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::ws_send': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::ws_send needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::ws_recv': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::ws_recv needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::ws_recv_text': safeNative(() => { throw new BadArg('net::unsupported_backend', 'net::ws_recv_text needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)'); }),
  'net::ws_close': () => 0,
};
export function netCall(name, args) {
  const fn = netNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return fn(...args.map(deref));
}

export function ioCall(name, args) {
  const fn = ioNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return fn(...args.map(deref));
}

// ---- the os natives ----
//
// std/os.js: the arguments after the program name, the environment, and the exit code. The
// argument list is the process's own, so `node program.mjs a b` gives ["a", "b"].
let caps = [];
export function setCaps(c) { caps = Array.isArray(c) ? c.slice() : []; }
// Sleep without a busy loop where the host has one. Atomics.wait is the only synchronous sleep
// JavaScript offers; a browser's main thread refuses it, so the fallback spins on the clock.
function sleepMillis(ms) {
  const shared = typeof SharedArrayBuffer === 'function' ? new SharedArrayBuffer(4) : null;
  if (shared && typeof Atomics === 'object' && typeof Atomics.wait === 'function') {
    try {
      Atomics.wait(new Int32Array(shared), 0, 0, ms);
      return;
    } catch (e) { /* browser main thread: fall through */ }
  }
  const until = Date.now() + ms;
  while (Date.now() < until) { /* spin */ }
}

// The platform name in the one spelling the library uses.
function platformName() {
  const p = globalThis.process;
  if (!p || typeof p.platform !== 'string') return 'browser';
  if (p.platform === 'darwin') return 'macos';
  if (p.platform === 'win32') return 'windows';
  if (p.platform === 'android') return 'android';
  return p.platform;
}

const osNatives = {
  'os::args': safeNative(() => {
    if (!caps.includes('args')) throw new BadArg('os::denied', 'os::args needs the capability: run with --cap=args');
    return { $vec: globalThis.ruuHost ? (globalThis.ruuHost.args ?? []).slice() : process.argv.slice(2) };
  }),
  'os::env': safeNative((name) => {
    if (!caps.includes('env')) throw new BadArg('os::denied', 'os::env needs the capability: run with --cap=env');
    checkStr(name, 'name');
    const v = globalThis.ruuHost ? (globalThis.ruuHost.env ?? {})[name] : process.env[name];
    return v === undefined ? null : String(v);
  }),
  'os::exit': (code) => { throw new RuuExit(Number(code)); },
  'os::sleep': safeNative((millis) => {
    const ms = Number(millis);
    if (ms <= 0) return undefined;
    sleepMillis(ms);
    return undefined;
  }),
  'os::platform': safeNative(() => platformName()),
  // The working directory a relative path resolves against. A browser build has none: the answer
  // there is the error, not a guess.
  'os::cwd': safeNative(() => {
    const p = globalThis.process;
    if (!p || typeof p.cwd !== 'function') return errRes('os::no_cwd', 'this build has no working directory');
    try {
      return okRes(p.cwd());
    } catch (e) {
      return errRes('os::no_cwd', `cannot read the working directory: ${e && e.message ? e.message : String(e)}`);
    }
  }),
  // HOME, then USERPROFILE, then HOMEDRIVE + HOMEPATH: the same three variables the interpreter
  // reads, and read here rather than through os::env so no capability is needed for a path.
  'os::home_dir': safeNative(() => {
    const e = globalThis.ruuHost ? (globalThis.ruuHost.env ?? {}) : (globalThis.process && globalThis.process.env) || {};
    if (e.HOME) return String(e.HOME);
    if (e.USERPROFILE) return String(e.USERPROFILE);
    return e.HOMEDRIVE && e.HOMEPATH ? String(e.HOMEDRIVE) + String(e.HOMEPATH) : null;
  }),
  // What the host reports: the browser's hardwareConcurrency, else node's parallelism, else 1.
  'os::cpu_count': safeNative(() => {
    const nav = globalThis.navigator;
    if (nav && typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0) return BigInt(nav.hardwareConcurrency);
    try {
      const os = nodeRequire('node:os');
      if (typeof os.availableParallelism === 'function') return BigInt(os.availableParallelism());
      const c = os.cpus();
      return BigInt(Array.isArray(c) && c.length ? c.length : 1);
    } catch {
      return 1n;
    }
  }),
  'os::monotonic_ms': safeNative(() => {
    const perf = globalThis.performance;
    return BigInt(Math.floor(perf && typeof perf.now === 'function' ? perf.now() : Date.now()));
  }),
};

export function osCall(name, args, where) {
  const fn = osNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the process natives ----
//
// std/process.js: start a child program, and either wait for it (process::run gives its exit
// code) or not (process::spawn gives its pid). The child inherits this program's streams, so
// there is no pipe to drain. Starting a child is a capability: without --cap=spawn both are
// denied with process::denied, the same trap the interpreter raises.
const procArgv = (v) => {
  const items = vecItems(v);
  if (!items.length) throw new BadArg('std::bad_arg', 'argv must not be empty: argv[0] is the program to run');
  return items.map((x, i) => {
    if (typeof x !== 'string') throw new BadArg('std::bad_arg', `argv[${i}] must be a string`);
    if (x.includes('\0')) throw new BadArg('std::bad_arg', `argv[${i}] contains a NUL byte`);
    return x;
  });
};
const procStartError = (prog, e) => {
  const code = e && e.code;
  if (code === 'ENOENT') return errRes('process::not_found', `no such program: ${prog}`);
  if (code === 'EACCES' || code === 'EPERM') return errRes('process::denied', `not allowed to run ${prog} (${code})`);
  return errRes('process::failed', `cannot run ${prog}: ${code || (e && e.message) || 'unknown error'}`);
};
// 128 + the signal number: the shell's convention for a child killed by a signal.
const procSignal = (name) => {
  const n = nodeRequire('node:os').constants.signals[name];
  return 128 + (typeof n === 'number' ? n : 0);
};
const processNatives = {
  'process::run': safeNative((argv) => {
    if (!caps.includes('spawn')) throw new BadArg('process::denied', 'process::run needs the capability: run with --cap=spawn');
    const a = procArgv(argv);
    const r = nodeRequire('node:child_process').spawnSync(a[0], a.slice(1), { stdio: 'inherit' });
    if (r.error) return procStartError(a[0], r.error);
    if (r.signal) return okRes(BigInt(procSignal(r.signal)));
    return okRes(BigInt(r.status === null ? 0 : r.status));
  }),
  'process::spawn': safeNative((argv) => {
    if (!caps.includes('spawn')) throw new BadArg('process::denied', 'process::spawn needs the capability: run with --cap=spawn');
    const a = procArgv(argv);
    const c = nodeRequire('node:child_process').spawn(a[0], a.slice(1), { stdio: 'inherit' });
    c.on('error', () => {});
    if (c.pid === undefined) return errRes('process::not_found', `no such program: ${a[0]}`);
    c.unref(); // a child this program does not wait for must not keep it alive
    return okRes(BigInt(c.pid));
  }),
};

export function processCall(name, args, where) {
  const fn = processNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

export function fsCall(name, args) {
  const fn = fsNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return fn(...args.map(deref));
}
// ---- the time natives ----
//
// std/time.js: instants as int64 milliseconds since the epoch, in UTC only, formatted at a
// fixed width so two backends can be compared as text. There is no local time anywhere here,
// because a time zone is a database that changes and a wrong offset would be silent.
const TIME_MS_PER_DAY = 86400000n;
const TIME_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TIME_WEEKDAYS = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']; // 1970-01-01 was a Thursday

const tPad = (n, w = 2) => String(n).padStart(w, '0');

// The four-digit-year range, which is what makes the formats a fixed width.
const TIME_MIN = -62167219200000n;   // 0000-01-01T00:00:00.000Z
const TIME_MAX = 253402300799999n;   // 9999-12-31T23:59:59.999Z

const tMillis = (v, what = 'instant') => {
  const x = numArg(v, what);
  if (x < TIME_MIN || x > TIME_MAX) {
    throw new BadArg('time::out_of_range', `${what} is outside the representable range`);
  }
  return x;
};

const tDate = (ms) => new Date(Number(ms));

function tFormatIso(ms) {
  const d = tDate(ms);
  return `${tPad(d.getUTCFullYear(), 4)}-${tPad(d.getUTCMonth() + 1)}-${tPad(d.getUTCDate())}T` +
    `${tPad(d.getUTCHours())}:${tPad(d.getUTCMinutes())}:${tPad(d.getUTCSeconds())}.${tPad(d.getUTCMilliseconds(), 3)}Z`;
}

const TIME_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/;
const TIME_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Howard Hinnant's civil-from-days: a date to a day count without a Date object, which would
// bring the host's local time into the answer.
function tDaysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return BigInt(era * 146097 + doe - 719468);
}

const tIsLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const tDaysInMonth = (y, m) => [31, tIsLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

function tParseIso(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const trimmed = text.trim();
  const m = TIME_ISO_RE.exec(trimmed);
  if (!m) {
    const d = TIME_DATE_RE.exec(trimmed);
    if (!d) throw new BadArg('time::bad_format', `"${text}" is not an ISO-8601 instant`);
    const year = Number(d[1]), month = Number(d[2]), day = Number(d[3]);
    if (month < 1 || month > 12) throw new BadArg('time::bad_format', `month ${month} is out of range`);
    if (day < 1 || day > tDaysInMonth(year, month)) throw new BadArg('time::bad_format', `day ${day} is out of range`);
    return tDaysFromCivil(year, month, day) * TIME_MS_PER_DAY;
  }
  const [, y, mo, da, h, mi, s = '0', frac = '', zone] = m;
  const year = Number(y), month = Number(mo), day = Number(da);
  const hour = Number(h), minute = Number(mi), second = Number(s);
  if (month < 1 || month > 12) throw new BadArg('time::bad_format', `month ${month} is out of range`);
  if (day < 1 || day > tDaysInMonth(year, month)) throw new BadArg('time::bad_format', `day ${day} is out of range`);
  if (hour > 23 || minute > 59 || second > 59) throw new BadArg('time::bad_format', 'time of day is out of range');
  // An instant is milliseconds. A finer fraction is refused rather than rounded away.
  if (frac.length > 3) throw new BadArg('time::bad_format', 'a fraction finer than a millisecond cannot be represented');
  const msPart = Number((frac + '000').slice(0, 3));
  let offsetMinutes = 0;
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2)), om = Number(digits.slice(2, 4));
    if (oh > 23 || om > 59) throw new BadArg('time::bad_format', 'time zone offset is out of range');
    offsetMinutes = sign * (oh * 60 + om);
  }
  const base = tDaysFromCivil(year, month, day) * TIME_MS_PER_DAY
    + BigInt(hour * 3600 + minute * 60 + second) * 1000n
    + BigInt(msPart);
  // Per-field checks are not enough: an offset can push a valid date past the
  // representable range, where no format could write it back.
  const instant = base - BigInt(offsetMinutes) * 60000n;
  if (instant < TIME_MIN || instant > TIME_MAX) throw new BadArg('time::out_of_range', 'instant is outside the representable range');
  return instant;
}

const timeNatives = {
  'time::now_millis': safeNative(() => BigInt(Date.now())),
  'time::now_unix': safeNative(() => BigInt(Date.now()) / 1000n),
  'time::format_iso': safeNative((v) => tFormatIso(tMillis(v))),
  'time::parse_iso': safeNative((s) => okRes(tParseIso(s))),
  'time::format_date': safeNative((v) => {
    const d = tDate(tMillis(v));
    return `${tPad(d.getUTCFullYear(), 4)}-${tPad(d.getUTCMonth() + 1)}-${tPad(d.getUTCDate())}`;
  }),
  'time::format_time': safeNative((v) => {
    const d = tDate(tMillis(v));
    return `${tPad(d.getUTCHours())}:${tPad(d.getUTCMinutes())}:${tPad(d.getUTCSeconds())}`;
  }),
  'time::format_month_name': safeNative((v) => TIME_MONTHS[tDate(tMillis(v)).getUTCMonth()]),
  'time::weekday': safeNative((v) => {
    // Floor division: -1 ms is still 1969-12-31, a Wednesday. Truncating toward zero would
    // put it in day 0, which was a Thursday.
    const ms = tMillis(v);
    const q = ms / TIME_MS_PER_DAY;
    const days = ms % TIME_MS_PER_DAY < 0n ? q - 1n : q;
    return TIME_WEEKDAYS[Number(((days % 7n) + 7n) % 7n)];
  }),
  'time::diff_millis': safeNative((a, b) => tMillis(a) - tMillis(b)),
  'time::add_millis': safeNative((v, delta) => {
    const base = tMillis(v);
    const d = numArg(delta, 'delta');
    return okRes(tMillis(base + d));
  }),
  'time::days_between': safeNative((a, b) => {
    const diff = tMillis(a) - tMillis(b);
    // Floor division toward negative infinity: a positive remainder of hours is dropped, a negative one carries a day.
    const q = diff / TIME_MS_PER_DAY;
    const r = diff % TIME_MS_PER_DAY;
    return r !== 0n && diff < 0n ? q - 1n : q;
  }),
  'time::is_leap_year': safeNative((y) => {
    const year = strIndex(y, 'year');
    if (year < 1 || year > 9999) throw new BadArg('time::out_of_range', 'year is out of range');
    return tIsLeap(year);
  }),
  'time::days_in_month': safeNative((y, m) => {
    const year = strIndex(y, 'year'), month = strIndex(m, 'month');
    if (year < 1 || year > 9999) throw new BadArg('time::out_of_range', 'year is out of range');
    if (month < 1 || month > 12) throw new BadArg('time::out_of_range', 'month is out of range');
    return okRes(BigInt(tDaysInMonth(year, month)));
  }),
};

export function timeCall(name, args, where) {
  const fn = timeNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return valueOnly(name, fn(...args.map(deref)), where);
}

// ---- the testing natives ----
//
// std/testing.js. A failure is a Result with code 'test::failed' carrying both values, so a
// program can collect failures and print a report. require() is the one that traps: `ruu test`
// already treats a trap as the failure of one test, so it slots into that runner.
const testLabel = (v) => (typeof v === 'string' ? v : null);

// Values are shown the way std/testing.js shows them: a string in quotes, none for null,
// () for unit, 0x and hex for bytes, and the type name for anything else.
function testShow(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v === null) return 'none';
  if (v === undefined) return '()';
  if (v instanceof Uint8Array) return '0x' + Array.from(v, (x) => x.toString(16).padStart(2, '0')).join('');
  if (isDec(v)) return fmtDec(v);
  if (typeof v === 'number') return String(v);
  return show(v); // a composite is shown the way to_string writes it
}

function testTypeName(v) {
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

const testEq = (actual, expected, what) => {
  if (!deepEq(actual, expected)) {
    return errRes('test::failed', `${what}: expected ${testShow(expected)}, found ${testShow(actual)}`);
  }
  return okRes(undefined);
};

const testingNatives = {
  'testing::eq_int': safeNative((actual, expected, what) => {
    if (typeof actual !== 'bigint' || typeof expected !== 'bigint') {
      throw new BadArg('std::bad_arg', 'eq_int needs two integers');
    }
    return testEq(actual, expected, testLabel(what) ?? 'eq_int');
  }),
  'testing::eq_string': safeNative((actual, expected, what) => {
    if (typeof actual !== 'string' || typeof expected !== 'string') {
      throw new BadArg('std::bad_arg', 'eq_string needs two strings');
    }
    return testEq(actual, expected, testLabel(what) ?? 'eq_string');
  }),
  'testing::eq_bool': safeNative((actual, expected, what) => {
    if (typeof actual !== 'boolean' || typeof expected !== 'boolean') {
      throw new BadArg('std::bad_arg', 'eq_bool needs two bools');
    }
    return testEq(actual, expected, testLabel(what) ?? 'eq_bool');
  }),
  'testing::eq_bytes': safeNative((actual, expected, what) => {
    if (!(actual instanceof Uint8Array) || !(expected instanceof Uint8Array)) {
      throw new BadArg('std::bad_arg', 'eq_bytes needs two bytes values');
    }
    return testEq(actual, expected, testLabel(what) ?? 'eq_bytes');
  }),
  'testing::eq_decimal': safeNative((actual, expected, what) => {
    if (!isDec(actual) || !isDec(expected)) throw new BadArg('std::bad_arg', 'eq_decimal needs two decimals');
    return testEq(actual, expected, testLabel(what) ?? 'eq_decimal');
  }),
  'testing::eq': safeNative((actual, expected, what) => testEq(actual, expected, testLabel(what) ?? 'eq')),
  'testing::check': safeNative((cond, what) => {
    if (typeof cond !== 'boolean') throw new BadArg('std::bad_arg', 'check needs a bool');
    return cond ? okRes(undefined) : errRes('test::failed', `${testLabel(what) ?? 'check'}: condition is false`);
  }),
  'testing::fail': safeNative((what) => errRes('test::failed', testLabel(what) ?? 'failed')),
  'testing::describe': safeNative((r) => {
    if (isOk(r)) return 'ok';
    if (isErr(r)) return `${r.vals[0].f.code}: ${r.vals[0].f.message}`;
    throw new BadArg('std::bad_arg', 'describe needs a Result');
  }),
  'testing::passed': safeNative((r) => {
    if (!isOk(r) && !isErr(r)) throw new BadArg('std::bad_arg', 'passed needs a Result');
    return isOk(r);
  }),
  // A trap on purpose: the message names the label, the code and the detail, and the
  // location is the call site so the report points at the failing line.
  'testing::require': (r, what, where) => {
    const name = testLabel(what) ?? 'required';
    if (isErr(r)) {
      const detail = r.vals[0].f;
      throw new RuuTrap('test', `${name}: ${detail.code}: ${detail.message}`, where);
    }
    if (!isOk(r)) throw new RuuTrap('test', `${name}: expected a Result value`, where);
    return undefined;
  },
};

export function testingCall(name, args, where) {
  const fn = testingNatives[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return fn(...args.map(deref), where);
}

// This is control flow, not a trap. Atomic blocks commit on propagation, and the
// nearest language function catches it after any inner blocks have unwound.
export class RuuReturn {
  constructor(value) { this.value = value; }
}
// `core::unwrap` is `?` with one difference: none TRAPS here instead of leaving the function.
// For a Result it does what `?` does - the Ok payload comes back, and an Err leaves the function
// with that Err - so this delegates rather than returning the value unchanged. It returned the
// value unchanged until a parity case caught it: `core::unwrap(string::insert(...))` printed
// `Result::Ok(aXYbc)` on the js backend and `aXYbc` on the interpreter, and the same wrapper then
// reached binary::len, which refused it as "value must be a bytes value".
export function unwrapOpt(value, where) {
  if (value === null || value === undefined) trap('unwrap', 'core::unwrap on none', where);
  return propagate(value);
}
export function propagate(value) {
  if (value === null || (value && value.$e === 'Result' && value.tag === 'Err')) {
    throw new RuuReturn(value);
  }
  return value && value.$e === 'Result' && value.tag === 'Ok' ? value.vals[0] : value;
}

// Argon2id and its variable-output BLAKE2b, kept in step with the reference
// in crypto/key/argon2.js. BigInt and V8 have the timing limitations described
// in docs/CRYPTO.md; this is not a side-channel-hardened implementation.
export const argon2Reference = (() => {
  class CryptoError extends Error {}
  const assertBytes = (x, name = 'value') => {
    if (!(x instanceof Uint8Array)) throw new TypeError(name + ' must be a Uint8Array');
  };
  const concat = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  };
  const le32 = (n) => { const out = new Uint8Array(4); new DataView(out.buffer).setUint32(0, n, true); return out; };
  const blake2b = (() => {
    const H512 = [7640891576956012808n, 13503953896175478587n, 4354685564936845355n, 11912009170470909681n, 5840696475078001361n, 11170449401992604703n, 2270897969802886507n, 6620516959819538809n];

const M64 = (1n << 64n) - 1n;
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
const rotr = (x, n) => ((x >> n) | (x << (64n - n))) & M64;

function compress(h, block, t, last) {
  const m = new Array(16);
  const dv = new DataView(block.buffer, block.byteOffset, 128);
  for (let i = 0; i < 16; i++) m[i] = dv.getBigUint64(8 * i, true);
  const v = [...h, ...H512];
  v[12] ^= t & M64;
  if (last) v[14] ^= M64;
  const G = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) & M64; v[d] = rotr(v[d] ^ v[a], 32n);
    v[c] = (v[c] + v[d]) & M64; v[b] = rotr(v[b] ^ v[c], 24n);
    v[a] = (v[a] + v[b] + y) & M64; v[d] = rotr(v[d] ^ v[a], 16n);
    v[c] = (v[c] + v[d]) & M64; v[b] = rotr(v[b] ^ v[c], 63n);
  };
  for (let r = 0; r < 12; r++) {
    const s = SIGMA[r % 10];
    G(0, 4, 8, 12, m[s[0]], m[s[1]]); G(1, 5, 9, 13, m[s[2]], m[s[3]]);
    G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
    G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]);
    G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]);
  }
  for (let i = 0; i < 8; i++) h[i] ^= v[i] ^ v[i + 8];
}

function blake2b(data, outLen = 64, key = new Uint8Array(0)) {
  assertBytes(data, 'data'); assertBytes(key, 'key');
  if (!Number.isInteger(outLen) || outLen < 1 || outLen > 64) throw new CryptoError('blake2b output length must be 1..64');
  if (key.length > 64) throw new CryptoError('blake2b key must be at most 64 bytes');
  const h = H512.slice();
  h[0] ^= BigInt(0x01010000 ^ (key.length << 8) ^ outLen);
  const msg = key.length ? concat(key, new Uint8Array(128 - key.length), data) : data;
  const blocks = Math.max(1, Math.ceil(msg.length / 128));
  for (let b = 0; b < blocks; b++) {
    const chunk = new Uint8Array(128);
    chunk.set(msg.subarray(b * 128, (b + 1) * 128));
    compress(h, chunk, BigInt(Math.min((b + 1) * 128, msg.length)), b === blocks - 1);
  }
  const out = new Uint8Array(64);
  const dv = new DataView(out.buffer);
  h.forEach((x, i) => dv.setBigUint64(8 * i, x, true));
  return out.slice(0, outLen);
}

    return blake2b;
  })();

// Argon2id, version 0x13 (RFC 9106). This is a clear reference implementation on BigInt
// words: correct but slow. It is meant for validating a native implementation and for
// small parameter sets, not for hashing passwords at production memory sizes.

const M64 = (1n << 64n) - 1n, M32 = 0xffffffffn;
const rotr = (x, n) => ((x >> n) | (x << (64n - n))) & M64;
const fBlaMka = (x, y) => (x + y + 2n * (x & M32) * (y & M32)) & M64;

// H' from RFC 9106 section 3.3: BLAKE2b stretched to any output length.
function hPrime(input, outLen) {
  if (outLen <= 64) return blake2b(concat(le32(outLen), input), outLen);
  const r = Math.ceil(outLen / 32) - 2;
  const out = new Uint8Array(outLen);
  let v = blake2b(concat(le32(outLen), input), 64);
  out.set(v.subarray(0, 32), 0);
  for (let i = 1; i < r; i++) { v = blake2b(v, 64); out.set(v.subarray(0, 32), 32 * i); }
  v = blake2b(v, outLen - 32 * r);
  out.set(v, 32 * r);
  return out;
}

function permute(v, idx) {
  const G = (a, b, c, d) => {
    v[idx[a]] = fBlaMka(v[idx[a]], v[idx[b]]); v[idx[d]] = rotr(v[idx[d]] ^ v[idx[a]], 32n);
    v[idx[c]] = fBlaMka(v[idx[c]], v[idx[d]]); v[idx[b]] = rotr(v[idx[b]] ^ v[idx[c]], 24n);
    v[idx[a]] = fBlaMka(v[idx[a]], v[idx[b]]); v[idx[d]] = rotr(v[idx[d]] ^ v[idx[a]], 16n);
    v[idx[c]] = fBlaMka(v[idx[c]], v[idx[d]]); v[idx[b]] = rotr(v[idx[b]] ^ v[idx[c]], 63n);
  };
  G(0, 4, 8, 12); G(1, 5, 9, 13); G(2, 6, 10, 14); G(3, 7, 11, 15);
  G(0, 5, 10, 15); G(1, 6, 11, 12); G(2, 7, 8, 13); G(3, 4, 9, 14);
}

// next = G(prev, ref), optionally XORed into the old content (passes after the first).
function fillBlock(prev, ref, next, withXor) {
  const R = new BigUint64Array(128);
  for (let i = 0; i < 128; i++) R[i] = ref[i] ^ prev[i];
  const tmp = R.slice();
  if (withXor) for (let i = 0; i < 128; i++) tmp[i] ^= next[i];
  for (let i = 0; i < 8; i++) permute(R, Array.from({ length: 16 }, (_, k) => 16 * i + k));
  for (let i = 0; i < 8; i++) {
    permute(R, Array.from({ length: 16 }, (_, k) => 2 * i + 16 * (k >> 1) + (k & 1)));
  }
  for (let i = 0; i < 128; i++) next[i] = tmp[i] ^ R[i];
}

const bytesToBlock = (b) => {
  const blk = new BigUint64Array(128);
  const dv = new DataView(b.buffer, b.byteOffset, 1024);
  for (let i = 0; i < 128; i++) blk[i] = dv.getBigUint64(8 * i, true);
  return blk;
};

function argon2id({ password, salt, secret = new Uint8Array(0), ad = new Uint8Array(0), t, m, p, tagLength = 32 }) {
  assertBytes(password, 'password'); assertBytes(salt, 'salt'); assertBytes(secret, 'secret'); assertBytes(ad, 'ad');
  if (salt.length < 8) throw new CryptoError('argon2 salt must be at least 8 bytes');
  if (!Number.isInteger(t) || t < 1) throw new CryptoError('argon2 passes (t) must be >= 1');
  if (!Number.isInteger(p) || p < 1 || p > 0xffffff) throw new CryptoError('argon2 lanes (p) out of range');
  if (!Number.isInteger(m) || m < 8 * p) throw new CryptoError('argon2 memory (m, KiB) must be >= 8 * p');
  // The memory matrix is allocated up front, so an absurd m would take the whole
  // process down before any work happened. 1 GiB is far above what a reference
  // implementation is for; a real deployment belongs in the native version.
  if (m > 1 << 20) throw new CryptoError('argon2 memory (m, KiB) must be at most 1048576');
  if (!Number.isInteger(tagLength) || tagLength < 4) throw new CryptoError('argon2 tag length must be >= 4');
  if (tagLength > 1024) throw new CryptoError('argon2 tag length must be at most 1024');

  const h0 = blake2b(concat(
    le32(p), le32(tagLength), le32(m), le32(t), le32(0x13), le32(2),
    le32(password.length), password, le32(salt.length), salt,
    le32(secret.length), secret, le32(ad.length), ad,
  ), 64);

  const mPrime = 4 * p * Math.floor(m / (4 * p));
  const q = mPrime / p;          // blocks per lane
  const seg = q / 4;             // blocks per segment
  const mem = Array.from({ length: p * q }, () => new BigUint64Array(128));
  for (let lane = 0; lane < p; lane++) {
    for (let col = 0; col < 2; col++) {
      mem[lane * q + col] = bytesToBlock(hPrime(concat(h0, le32(col), le32(lane)), 1024));
    }
  }

  const zero = new BigUint64Array(128);
  for (let pass = 0; pass < t; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      for (let lane = 0; lane < p; lane++) {
        // Argon2id: data-independent addressing only in the first half of the first pass.
        const independent = pass === 0 && slice < 2;
        const input = new BigUint64Array(128), addr = new BigUint64Array(128);
        const nextAddresses = () => {
          input[6]++;
          fillBlock(zero, input, addr, false);
          fillBlock(zero, addr, addr, false);
        };
        if (independent) {
          input[0] = BigInt(pass); input[1] = BigInt(lane); input[2] = BigInt(slice);
          input[3] = BigInt(mPrime); input[4] = BigInt(t); input[5] = 2n;
        }
        let start = 0;
        if (pass === 0 && slice === 0) { start = 2; if (independent) nextAddresses(); }
        for (let i = start; i < seg; i++) {
          const cur = lane * q + slice * seg + i;
          const prevIdx = cur % q === 0 ? cur + q - 1 : cur - 1;
          let rand;
          if (independent) {
            if (i % 128 === 0) nextAddresses();
            rand = addr[i % 128];
          } else rand = mem[prevIdx][0];
          let refLane = Number((rand >> 32n) % BigInt(p));
          if (pass === 0 && slice === 0) refLane = lane;
          const same = refLane === lane;
          let area;
          if (pass === 0) {
            if (slice === 0) area = i - 1;
            else area = same ? slice * seg + i - 1 : slice * seg + (i === 0 ? -1 : 0);
          } else {
            area = same ? q - seg + i - 1 : q - seg + (i === 0 ? -1 : 0);
          }
          const r32 = rand & M32;
          let rel = (r32 * r32) >> 32n;
          rel = BigInt(area) - 1n - ((BigInt(area) * rel) >> 32n);
          const startPos = pass === 0 ? 0 : slice === 3 ? 0 : (slice + 1) * seg;
          const refIdx = Number((BigInt(startPos) + rel) % BigInt(q));
          fillBlock(mem[prevIdx], mem[refLane * q + refIdx], mem[cur], pass !== 0);
        }
      }
    }
  }

  const fin = mem[q - 1].slice();
  for (let lane = 1; lane < p; lane++) for (let i = 0; i < 128; i++) fin[i] ^= mem[lane * q + q - 1][i];
  const bytes = new Uint8Array(1024);
  const dv = new DataView(bytes.buffer);
  for (let i = 0; i < 128; i++) dv.setBigUint64(8 * i, fin[i], true);
  return hPrime(bytes, tagLength);
}

  argon2id.blake2b = blake2b;
  return argon2id;
})();


// A deliberately narrow JS host boundary. Integer ABI values are Numbers up to
// 32 bits and BigInts at 64 bits; objects and references never cross it.
function validHostString(v) {
  if(typeof v !== 'string' || v.includes('\0'))return false;
  for(let i=0;i<v.length;i++){
    const c=v.charCodeAt(i);
    if(c>=0xd800 && c<=0xdbff){const next=v.charCodeAt(++i);if(!(next>=0xdc00 && next<=0xdfff))return false;}
    else if(c>=0xdc00 && c<=0xdfff)return false;
  }
  return true;
}
export function hostCall(name, args, types, ret, where) {
  const host = globalThis.ruuHost;
  let fn;
  try { if (host && Object.hasOwn(host, name)) fn = host[name]; }
  catch { trap('host', `cannot read host function '${name}'`, where); }
  if (typeof fn !== 'function') trap('host', `missing host function '${name}' in globalThis.ruuHost`, where);
  const valid = (v, t) => t === 'unit' ? v === undefined :
    t === 'bool' ? typeof v === 'boolean' : t === 'string' ? validHostString(v) : t === 'bytes' ? v instanceof Uint8Array :
    t === 'float64' ? typeof v === 'number' && Number.isFinite(v) :
    t === 'int64' ? (typeof v === 'number' ? Number.isSafeInteger(v) : typeof v === 'bigint' && v >= -(1n << 63n) && v < (1n << 63n)) :
    typeof v === 'number' && Number.isInteger(v) && (t === 'int32' ? v >= -2147483648 && v <= 2147483647 : v >= 0 && v <= 4294967295);
  const outgoing = args.map((v,i) => {
    if (types[i].startsWith('callback:')) {
      if (typeof v !== 'function') trap('host', `invalid callback argument ${i+1} to '${name}'`, where);
      return (...incoming) => runMain(() => {
        const params=types[i].slice(9)==='unit'?[]:types[i].slice(9).split(',');
        if(incoming.length!==params.length||incoming.some((x,k)=>!valid(x,params[k])))trap('host',`invalid callback input from '${name}'`,where);
        v(...incoming.map((x,k)=>params[k]==='int32'?BigInt(x):x));
      });
    }
    return ['int32','uint32'].includes(types[i]) ? Number(v) : v;
  });
  outgoing.forEach((v,i) => { if (!types[i].startsWith('callback:') && !valid(v,types[i])) trap('host', `invalid argument ${i+1} to host function '${name}'`, where); });
  let result;
  try { result = fn.apply(host, outgoing); }
  catch { trap('host', `host function '${name}' threw an exception`, where); }
  if (!valid(result,ret)) trap('host', `host function '${name}' returned an invalid ${ret}`, where);
  return ['int32','uint32','int64'].includes(ret) ? BigInt(result) : result;
}

// Node builds get the same larger execution stack as the CLI. Browsers keep their own stack.
export async function runEntry(fn, url, isAsync=false, initialize=null) {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const { isMainThread, Worker } = await import('node:worker_threads');
    const { pathToFileURL } = await import('node:url');
    if (isMainThread && process.argv[1] && pathToFileURL(process.argv[1]).href === url) {
      const worker = new Worker(new URL(url), { argv: process.argv.slice(2), resourceLimits: { stackSizeMb: 256 } });
      worker.on('error', error => { console.error(error.message); process.exitCode = 1; });
      const code = await new Promise(resolve => worker.on('exit', resolve));
      process.exitCode = code;
      return;
    }
  }
  if(isAsync){try{if(initialize)initialize();const {awaitInt64}=await import('./ruu-concurrency.mjs');const value=await awaitInt64(fn());runMain(()=>value);}catch(error){runMain(()=>{throw error;});}}else runMain(()=>{if(initialize)initialize();return fn();});
}

export function globalRead(value,name,where,ready){if(!ready)trap('init',`module var '${name}' read before initialization`,where);return value;}

// ---- float::, path:: and rand:: ----
//
// The three modules added after 0.7.0. float:: is the IEEE-754 surface: total, NaN
// propagating, and the same values the native runtime gets from its libm. path:: is lexical
// and speaks the forward-slash form on every platform. rand:: is xoshiro256** seeded through
// splitmix64, the same generator and the same sequence as std/rand.js and the native runtime.

const fnum = (v, what = 'value') => {
  if (typeof v !== 'number') throw new BadArg('std::bad_arg', `${what} must be a float64`);
  return v;
};
const plainValue = (r, name, where) => {
  if (r && r.$e === 'Result' && r.tag === 'Err') {
    const f = r.vals[0].f;
    trap('std', `${name}: ${f.message} (${f.code})`, where);
  }
  return r;
};
const roundHalfAway = (x) => (!Number.isFinite(x) ? x : x < 0 ? -Math.round(-x) : Math.round(x));
const roundHalfEven = (x) => {
  if (!Number.isFinite(x)) return x;
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
};

const floatTable = {
  'float::pi': safeNative(() => Math.PI),
  'float::e': safeNative(() => Math.E),
  'float::epsilon': safeNative(() => Number.EPSILON),
  'float::max_value': safeNative(() => Number.MAX_VALUE),
  'float::min_positive': safeNative(() => Number.MIN_VALUE),
  'float::infinity': safeNative(() => Infinity),
  'float::nan': safeNative(() => NaN),
  'float::is_nan': safeNative((x) => Number.isNaN(fnum(x))),
  'float::is_finite': safeNative((x) => Number.isFinite(fnum(x))),
  'float::is_infinite': safeNative((x) => { const v = fnum(x); return !Number.isNaN(v) && !Number.isFinite(v); }),
  'float::sign': safeNative((x) => {
    const v = fnum(x);
    if (Number.isNaN(v)) return v;
    return v > 0 ? 1 : v < 0 ? -1 : v;
  }),
  'float::abs': safeNative((x) => Math.abs(fnum(x))),
  'float::floor': safeNative((x) => Math.floor(fnum(x))),
  'float::ceil': safeNative((x) => Math.ceil(fnum(x))),
  'float::trunc': safeNative((x) => Math.trunc(fnum(x))),
  'float::round': safeNative((x) => roundHalfAway(fnum(x))),
  'float::round_half_even': safeNative((x) => roundHalfEven(fnum(x))),
  'float::fract': safeNative((x) => { const v = fnum(x); return v - Math.trunc(v); }),
  'float::sqrt': safeNative((x) => Math.sqrt(fnum(x))),
  'float::lerp': safeNative((a, b, t) => {
    const x = fnum(a, 'a'), y = fnum(b, 'b'), u = fnum(t, 't');
    return x + (y - x) * u;
  }),
  'float::clamp': safeNative((x, lo, hi) => {
    const v = fnum(x), l = fnum(lo, 'low'), h = fnum(hi, 'high');
    if (l > h) return NaN;
    return v < l ? l : v > h ? h : v;
  }),
};
export function floatCall(name, args, where) {
  const fn = floatTable[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return plainValue(fn(...args.map(deref)), name, where);
}

const fileNameSpan = (p) => {
  let e = p.length;
  while (e > 0 && p[e - 1] === '/') e--;
  let s = e;
  while (s > 0 && p[s - 1] !== '/') s--;
  return [s, e];
};
const extSpan = (p) => {
  const [s, e] = fileNameSpan(p);
  let dot = e;
  for (let i = e; i > s; i--) if (p[i - 1] === '.') { dot = i - 1; break; }
  if (dot === e || dot === s || dot + 1 === e) return [0, 0];
  return [dot + 1, e];
};
const pathNormalize = (p) => {
  const abs = p.startsWith('/');
  const out = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') { out.pop(); continue; }
      if (abs) continue;
      out.push('..');
      continue;
    }
    out.push(part);
  }
  const body = out.join('/');
  if (abs) return '/' + body;
  return body === '' ? '.' : body;
};
const pathParent = (p) => {
  let e = p.length;
  while (e > 0 && p[e - 1] === '/') e--;
  if (e === 0) return p.length > 0 ? '/' : '.';
  let s = e;
  while (s > 0 && p[s - 1] !== '/') s--;
  if (s === 0) return '.';
  let t = s;
  while (t > 0 && p[t - 1] === '/') t--;
  return t === 0 ? '/' : p.slice(0, t);
};

const pathTable = {
  'path::separator': safeNative(() => (typeof process !== 'undefined' && process.platform === 'win32' ? '\\' : '/')),
  'path::is_absolute': safeNative((p) => checkStr(p).startsWith('/')),
  'path::normalize': safeNative((p) => pathNormalize(checkStr(p))),
  'path::file_name': safeNative((p) => {
    const [s, e] = fileNameSpan(checkStr(p));
    return p.slice(s, e);
  }),
  'path::extension': safeNative((p) => {
    const [s, e] = extSpan(checkStr(p));
    return s === e ? '' : p.slice(s, e);
  }),
  'path::stem': safeNative((p) => {
    checkStr(p);
    const [s, e] = fileNameSpan(p);
    const [xs] = extSpan(p);
    return p.slice(s, xs > 0 ? xs - 1 : e);
  }),
  'path::parent': safeNative((p) => pathParent(checkStr(p))),
  'path::with_extension': safeNative((p, ext) => {
    checkStr(p);
    let x = checkStr(ext, 'extension');
    if (x.startsWith('.')) x = x.slice(1);
    const [, e] = fileNameSpan(p);
    const [xs] = extSpan(p);
    const stemEnd = xs > 0 ? xs - 1 : e;
    const head = p.slice(0, stemEnd);
    return x === '' ? head : head + '.' + x;
  }),
  'path::components': safeNative((p) => {
    const n = pathNormalize(checkStr(p));
    if (n === '.') return { $vec: [] };
    if (n === '/') return { $vec: ['/'] };
    const abs = n.startsWith('/');
    const parts = n.split('/').filter((x) => x !== '');
    return { $vec: abs ? ['/', ...parts] : parts };
  }),
};
export function pathCall(name, args, where) {
  const fn = pathTable[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  return plainValue(fn(...args.map(deref)), name, where);
}

const R64 = (1n << 64n) - 1n;
const R2_64 = 1n << 64n;
const rotl64 = (x, k) => ((x << k) | (x >> (64n - k))) & R64;
const randState = [0n, 0n, 0n, 0n];
let randSeeded = false;
function randSeedState(seed) {
  let x = BigInt.asUintN(64, seed);
  for (let i = 0; i < 4; i++) {
    x = (x + 0x9E3779B97F4A7C15n) & R64;
    let z = x;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & R64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & R64;
    randState[i] = z ^ (z >> 31n);
  }
  randSeeded = true;
}
function randOsSeed() {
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
function randNext() {
  if (!randSeeded) randSeedState(randOsSeed());
  const result = (rotl64((randState[1] * 5n) & R64, 7n) * 9n) & R64;
  const t = (randState[1] << 17n) & R64;
  randState[2] ^= randState[0];
  randState[3] ^= randState[1];
  randState[1] ^= randState[2];
  randState[0] ^= randState[3];
  randState[2] ^= t;
  randState[3] = rotl64(randState[3], 45n);
  return result;
}
function randUniform(range) {
  if (range === R2_64) return randNext();
  const limit = R2_64 - (R2_64 % range);
  for (;;) {
    const x = randNext();
    if (x < limit) return x % range;
  }
}
const intArg = (v, what = 'value') => {
  if (typeof v !== 'bigint') throw new BadArg('std::bad_arg', `${what} must be an int64`);
  return v;
};

const randTable = {
  'rand::seed': safeNative((s) => { randSeedState(intArg(s, 'seed')); }),
  'rand::int_in': safeNative((lo, hi) => {
    const a = intArg(lo, 'low'), b = intArg(hi, 'high');
    if (a > b) return errRes('std::bad_arg', `int_in needs low <= high, got ${a} > ${b}`);
    return okRes(a + randUniform(b - a + 1n));
  }),
  'rand::pick': safeNative((n) => {
    const k = intArg(n, 'count');
    if (k <= 0n) return errRes('std::bad_arg', `pick needs a count above zero, got ${k}`);
    return okRes(randUniform(k));
  }),
  'rand::float01': safeNative(() => Number(randNext() >> 11n) / 9007199254740992),
  'rand::bool': safeNative(() => (randNext() & 1n) === 1n),
  'rand::shuffle_int': safeNative((v) => {
    const items = v && v.$vec ? v.$vec : null;
    if (!items) throw new BadArg('std::bad_arg', 'shuffle_int needs a Vec<int64>');
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Number(randUniform(BigInt(i + 1)));
      const t = out[i]; out[i] = out[j]; out[j] = t;
    }
    return { $vec: out };
  }),
};
const RAND_RESULT = new Set(['rand::int_in', 'rand::pick']);
export function randCall(name, args, where) {
  const fn = randTable[name];
  if (!fn) throw new Error(`no implementation for ${name}`);
  const r = fn(...args.map(deref));
  return RAND_RESULT.has(name) ? r : plainValue(r, name, where);
}

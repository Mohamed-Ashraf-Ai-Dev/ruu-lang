// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Type representation shared by the checker, IR lowering and backends.
// Types are plain frozen-ish objects tagged with `k`; primitives are interned.

const INTS = new Map();
for (const bits of [8, 16, 32, 64, 128]) {
  INTS.set(`int${bits}`, { bits, signed: true });
  INTS.set(`uint${bits}`, { bits, signed: false });
}

export const PRIM_NAMES = new Set([
  ...INTS.keys(), 'float32', 'float64', 'decimal', 'money', 'bool', 'string', 'bytes',
  'secret', 'timestamp', 'secure_id', 'proof', 'verified',
]);

const interned = new Map();
export const prim = (name) => {
  if (!interned.has(name)) interned.set(name, Object.freeze({ k: 'prim', name }));
  return interned.get(name);
};

export const UNIT = Object.freeze({ k: 'unit' });
export const NEVER = Object.freeze({ k: 'never' }); // type of code that never falls through
export const ERR = Object.freeze({ k: 'err' });     // already reported; suppresses cascades

export const opt = (inner) => ({ k: 'opt', inner });
export const ref = (mut, inner) => ({ k: 'ref', mut, inner });
export const array = (elem, len = null) => ({ k: 'array', elem, len });
export const tuple = (elems) => ({ k: 'tuple', elems });
// `borrows` is a Set of parameter indices the fn type promises are borrowed for the whole call (the
// callee neither keeps nor returns them). Absent means every parameter may be kept, which is the
// conservative reading and the one every type built without an annotation keeps.
export const fnType = (params, ret, borrows) =>
  borrows && borrows.length ? { k: 'fn', params, ret, borrows: new Set(borrows) } : { k: 'fn', params, ret };
export const named = (kind, name) => ({ k: 'named', kind, name }); // kind: 'struct' | 'enum'
// A trait object: holds any value whose type implements `name`, dispatched at run time.
export const dynType = (name) => ({ k: 'dyn', name });
export const rangeType = (elem) => ({ k: 'range', elem });

export const isInt = (t) => t.k === 'prim' && INTS.has(t.name);
export const isFloat = (t) => t.k === 'prim' && (t.name === 'float32' || t.name === 'float64');
export const isPrim = (t, name) => t.k === 'prim' && t.name === name;
export const isSigned = (t) => INTS.get(t.name).signed;

export function intRange(t) {
  const { bits, signed } = INTS.get(t.name);
  const b = BigInt(bits);
  return signed ? [-(1n << (b - 1n)), (1n << (b - 1n)) - 1n] : [0n, (1n << b) - 1n];
}

export function equal(a, b) {
  if (a.k === 'err' || b.k === 'err') return true;
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'prim': return a.name === b.name;
    case 'named': return a.name === b.name;
    case 'opt': return equal(a.inner, b.inner);
    case 'ref': return a.mut === b.mut && equal(a.inner, b.inner);
    case 'array': return a.len === b.len && equal(a.elem, b.elem);
    case 'tuple': return a.elems.length === b.elems.length && a.elems.every((e, i) => equal(e, b.elems[i]));
    case 'fn': return a.params.length === b.params.length && a.params.every((p, i) => equal(p, b.params[i])) && equal(a.ret, b.ret);
    case 'range': return equal(a.elem, b.elem);
    case 'dyn': return a.name === b.name;
    case 'unit': case 'never': return true;
    // Every kind the type system builds has a case above. An unknown kind is not "equal to
    // anything": answering `true` here makes two different types compare equal, and `assignable`
    // then accepts a value of one as the other. Fail instead, so a new kind is a red test here
    // rather than a silent widening of what the checker accepts.
    default:
      throw new Error(`type equality has no case for kind '${a?.k}': add one, because a verdict for an unknown kind makes different types compare equal`);
  }
}

// One-way compatibility: a value of `from` may be used where `to` is expected.
export function assignable(from, to) {
  if (from.k === 'never' || from.k === 'err' || to.k === 'err') return true;
  if (equal(from, to)) return true;
  if (to.k === 'opt' && assignable(from, to.inner)) return true;
  if (from.k === 'ref' && to.k === 'ref' && from.mut && !to.mut) return equal(from.inner, to.inner);
  if (from.k === 'array' && to.k === 'array' && to.len === null) return equal(from.elem, to.elem);
  return false;
}

export function show(t) {
  switch (t.k) {
    case 'prim': return t.name;
    case 'named': return t.name;
    case 'unit': return '()';
    case 'never': return 'never';
    case 'err': return '<error>';
    case 'opt': return `?${show(t.inner)}`;
    case 'ref': return `&${t.mut ? 'mut ' : ''}${show(t.inner)}`;
    case 'array': return t.len === null ? `[${show(t.elem)}]` : `[${show(t.elem)}; ${t.len}]`;
    case 'tuple': return `(${t.elems.map(show).join(', ')})`;
    case 'fn': return `fn(${t.params.map(show).join(', ')}) -> ${show(t.ret)}`;
    case 'range': return `range<${show(t.elem)}>`;
    case 'dyn': return `dyn ${t.name}`;
  }
}

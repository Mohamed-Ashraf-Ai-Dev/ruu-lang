// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Native half of the built-in `Vec<T>`. Signatures are installed by the checker
// (installVec in compiler/semantic/checker.js); a value is { $vec: [...] }.
//
// Every mutation records an undo step so an `atomic` block can roll it back.

import { Trap } from '../compiler/interpreter/errors.js';

const items = (it, ref) => it.deref(ref).$vec;

export const VEC_NATIVE = {
  vec_new: () => ({ $vec: [] }),
  vec_from: (it, [arr]) => ({ $vec: arr.slice() }),
  vec_len: (it, [self]) => BigInt(items(it, self).length),
  vec_is_empty: (it, [self]) => items(it, self).length === 0,
  vec_get: (it, [self, i]) => {
    const a = items(it, self);
    // The checker makes indices unsigned, but a value that reaches here anyway
    // must not read a[-1]: a negative index is "no element", like any other miss.
    return i >= 0n && i < BigInt(a.length) ? a[Number(i)] : null;
  },
  vec_push: (it, [self, x]) => {
    const a = items(it, self);
    a.push(x);
    it.record(() => a.pop());
  },
  vec_pop: (it, [self]) => {
    const a = items(it, self);
    if (!a.length) return null;
    const x = a.pop();
    it.record(() => a.push(x));
    return x;
  },
  vec_set: (it, [self, i, x]) => {
    const a = items(it, self);
    // A negative index would quietly become a property of the array instead of
    // an element, so it traps like any other out-of-bounds write.
    if (i < 0n || i >= BigInt(a.length)) throw new Trap('bounds', `index ${i} out of bounds for length ${a.length}`, it.callNode);
    const k = Number(i), old = a[k];
    a[k] = x;
    it.record(() => { a[k] = old; });
  },
  // insert(i, x): shifts the tail right; i == len appends; i > len traps like set.
  vec_insert: (it, [self, i, x]) => {
    const a = items(it, self);
    if (i < 0n || i > BigInt(a.length)) throw new Trap('bounds', `index ${i} out of bounds for length ${a.length}`, it.callNode);
    const k = Number(i);
    a.splice(k, 0, x);
    it.record(() => { a.splice(k, 1); });
  },
  // remove(i): takes the element out, shifts the tail left and returns it.
  vec_remove: (it, [self, i]) => {
    const a = items(it, self);
    if (i < 0n || i >= BigInt(a.length)) throw new Trap('bounds', `index ${i} out of bounds for length ${a.length}`, it.callNode);
    const k = Number(i);
    const x = a.splice(k, 1)[0];
    it.record(() => { a.splice(k, 0, x); });
    return x;
  },
  vec_clear: (it, [self]) => {
    const a = items(it, self);
    const old = a.splice(0);
    it.record(() => { for (let i = 0; i < old.length; i++) a.push(old[i]); });
  },
};

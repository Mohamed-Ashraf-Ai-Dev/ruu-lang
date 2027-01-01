// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The std functions a backend cannot serve, and the sentence that says why.
//
// THE STRINGS LIVE IN THE STD MODULES, not here. Each module exports UNAVAILABLE (the names it
// cannot serve on the interpreter and the js backend) and UNAVAILABLE_REASON (one sentence). This
// file only joins them into one map, so the build refusal and the run-time trap read the same text
// and cannot drift: a hand-kept second copy is exactly how value_only.js went stale when the trap
// lists fell behind.
import { UNAVAILABLE as NET_UNAVAILABLE, UNAVAILABLE_REASON as NET_REASON } from '../../std/network.js';
import { UNAVAILABLE as IMG_UNAVAILABLE, UNAVAILABLE_REASON as IMG_REASON } from '../../std/image.js';
import { UNAVAILABLE as SQL_UNAVAILABLE, UNAVAILABLE_REASON as SQL_REASON } from '../../std/sqlite.js';
import { UNAVAILABLE as TEXT_UNAVAILABLE, UNAVAILABLE_REASON as TEXT_REASON } from '../../std/text.js';
import { UNAVAILABLE as FFI_UNAVAILABLE, UNAVAILABLE_REASON as FFI_REASON } from '../../std/ffi.js';

// TWO CLASSES, AND THEY ARE NOT TREATED THE SAME ON PURPOSE.
//
// THE TRAP CLASS (img, text): a plain return type, so the only possible outcome on a backend
// without the C library is a run-time trap. There is no value a program could handle, so the call
// is refused at BUILD time - the same way wasm refuses it - instead of building a program whose
// every run ends in a trap.
//
// THE CATCHABLE CLASS (sql, ffi, net): the signature returns a Result, which says "this can fail".
// Refusing to compile it would delete a use the signature offers, and Ruu has no conditional
// compilation, so a program could no longer be written to ask whether a capability exists and carry
// on. Those keep building and keep returning their typed Err at run time, as the interpreter does.
const TRAP_GROUPS = [
  [IMG_UNAVAILABLE, IMG_REASON],
  [TEXT_UNAVAILABLE, TEXT_REASON],
];
const CATCHABLE_GROUPS = [
  [NET_UNAVAILABLE, NET_REASON],
  [SQL_UNAVAILABLE, SQL_REASON],
  [FFI_UNAVAILABLE, FFI_REASON],
];

export const TRAP_REFUSALS = new Map();
for (const [names, reason] of TRAP_GROUPS) for (const n of names) TRAP_REFUSALS.set(n, reason);

export const CATCHABLE_REFUSALS = new Map();
for (const [names, reason] of CATCHABLE_GROUPS) for (const n of names) CATCHABLE_REFUSALS.set(n, reason);

export const STD_REFUSALS = new Map([...TRAP_REFUSALS, ...CATCHABLE_REFUSALS]);

// The sentence for a function this build must refuse, or null when the call may be built.
export function refusalFor(fn) {
  return TRAP_REFUSALS.get(fn) ?? null;
}

// The sentence for a function that builds and fails at run time on this backend, or null.
export function runtimeRefusalFor(fn) {
  return CATCHABLE_REFUSALS.get(fn) ?? null;
}

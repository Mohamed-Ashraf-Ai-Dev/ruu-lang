// The set of std functions whose signature returns a plain type (anything but a Result, `any` or
// unit). The std layer reports bad input as an Err Result, which cannot be used as a float64, a
// string, a bytes or any other plain type, so at the call site the Err becomes a located trap.
//
// It is derived from std/signatures.js and never written by hand. It used to be two hand-kept
// lists, one in the interpreter and one in the js runtime, and both went stale: 35 plain-returning
// functions were missing from them, so a bad argument to float::abs or path::parent leaked an Err
// into a plain slot instead of trapping.
//
// The interpreter and this file's other importers use the set directly. The js runtime is copied
// verbatim into every build, so compiler/backend/js.js replaces its import of this module with the
// literal set when it emits; there is still only one source for it, this file.
import { SIGNATURES } from '../../std/signatures.js';

export const VALUE_ONLY = new Set(Object.entries(SIGNATURES)
  .filter(([, sig]) => !sig.ret.startsWith('Result<') && sig.ret !== 'any' && sig.ret !== '()')
  .map(([name]) => name));

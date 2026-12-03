// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The backend seam: where the compiler stops being language-specific and starts
// producing something that can run.
//
// A backend is an object with this shape (see compiler/backend/README.md):
//
//   id          short name used as `--backend <id>`
//   target      one line saying what it produces
//   status      'works' when the code path is complete, 'missing-toolchain' when the
//               only thing in the way is software this machine does not have
//   summary     a sentence for `ruu backends`
//   coverage    what it accepts, so a rejection is never a surprise
//   available() {ok, reason}   whether this machine can use it right now
//   emit(unit)  -> artifact {backend, files: [{path, contents}], entry, note?}
//   run(unit)   optional; only for backends that execute in this process
//
// The front end (lexer, parser, checker, ownership, IR, optimizer) is shared. Adding a
// backend means adding one module and one line in BACKENDS.

import interpreted from './interpreted.js';
import js from './js.js';
import llvm from './llvm.js';
import wasm from './wasm.js';

export { BackendError, UnsupportedByBackend } from './errors.js';

export const BACKENDS = new Map([
  [interpreted.id, interpreted],
  [js.id, js],
  [llvm.id, llvm],
  [wasm.id, wasm],
]);

export function listBackends() {
  return [...BACKENDS.values()];
}

export function getBackend(id) {
  const b = BACKENDS.get(id);
  if (b) return b;
  const known = listBackends().map((x) => x.id).join(', ');
  throw new Error(`unknown backend '${id}' (known backends: ${known})`);
}

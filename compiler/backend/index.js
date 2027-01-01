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

export { BackendError, UnsupportedByBackend } from './errors.js';

// A backend is imported the first time something asks for it, and not before. `ruu run` is the
// interpreter, and it must not pay for the llvm and wasm module graphs: measured on 783e2f6f,
// importing llvm.js costs 61-78 ms and wasm.js 63-64 ms of a 330 ms fixed startup, and the
// interpreter uses neither. The seam is async because the backends' graphs contain top-level
// await, which require() cannot cross.
const LOADERS = new Map([
  ['interpreted', () => './interpreted.js'],
  ['js', () => './js.js'],
  ['llvm', () => './llvm.js'],
  ['wasm', () => './wasm.js'],
]);

const loaded = new Map();

async function load(id) {
  const hit = loaded.get(id);
  if (hit) return hit;
  const spec = LOADERS.get(id);
  if (!spec) return null;
  const mod = await import(spec());
  const b = mod.default ?? mod;
  if (b.id !== id) throw new Error(`backend module ${spec()} reports id '${b.id}', not '${id}'`);
  loaded.set(id, b);
  return b;
}

export const BACKEND_IDS = [...LOADERS.keys()];

export async function listBackends() {
  return await Promise.all(BACKEND_IDS.map((id) => load(id)));
}

export async function getBackend(id) {
  const b = await load(id);
  if (b) return b;
  throw new Error(`unknown backend '${id}' (known backends: ${BACKEND_IDS.join(', ')})`);
}

// For a caller that hands a getter to code it does not control (the APK builder). It answers only
// for a backend that is already loaded, and says so instead of importing behind the caller's back.
export function getBackendLoaded(id) {
  const b = loaded.get(id);
  if (b) return b;
  throw new Error(`backend '${id}' is not loaded: await getBackend('${id}') before using this getter`);
}

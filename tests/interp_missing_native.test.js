// The interpreter is the only backend that could reach a declared native with no implementation
// without saying so.
//
// The checker accepts a call when a signature exists (std/signatures.js is the universe), so a name
// that is declared and implemented nowhere reaches each backend with a different answer:
//
//   llvm   error[E-BACKEND]: llvm cannot compile Call at 2:23: no function is compiled for
//          'probe::ghost'  - named, located, exit 1, and it refuses from dead code too
//   wasm   identical
//   js     identical
//   THE INTERPRETER: exit 0 from `ruu check` and from `ruu build --backend=interpreted`, then at
//          run time "internal error ... Cannot read properties of undefined (reading 'get')" with
//          "this is a bug in ruu, not in your program" - a property read on the method table of a
//          namespace that is not a type. In dead code it never noticed at all.
//
// So the class was prevented at one door and unguarded at three, and the unguarded one was the
// backend a user reaches first. The fix is one guard at the call site: if the name is not a method
// table entry, refuse with the name in the message, as the other three do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Interp, Trap } from '../compiler/interpreter/interpreter.js';

const emptyEnv = () => ({
  methods: new Map(),
  enums: new Map(),
  fns: new Map(),
  structs: new Map(),
  variants: new Map(),
});
const mk = () => new Interp({ items: [] }, emptyEnv(), () => {});

test('a declared native the interpreter cannot run is a named refusal, not an internal error', () => {
  const interp = mk();
  const node = { type: 'Path', segments: ['probe', 'ghost'], line: 2, col: 23, file: 'ghost.ruu' };
  assert.throws(
    () => interp.path(node),
    (err) => {
      assert.ok(err instanceof Trap, 'the refusal must be a Trap, which the CLI reports as a program error');
      assert.equal(err.kind, 'backend');
      assert.match(err.message, /the interpreter has no implementation of 'probe::ghost'/);
      assert.doesNotMatch(err.message, /Cannot read properties|is a bug in ruu/);
      return true;
    },
  );
});

test('a name that IS implemented is unaffected by the guard', () => {
  const interp = mk();
  const fn = () => 1n;
  interp.env.methods.set('P', new Map([['bump', { name: 'bump', owner: 'P', node: { params: [], body: { type: 'Block', stmts: [] } }, params: [], ret: { k: 'prim', name: 'int64' } }]]));
  const v = interp.path({ type: 'Path', segments: ['P', 'bump'], line: 1, col: 1 });
  assert.equal(typeof v, 'function', 'a real method must still resolve to a callable');
});

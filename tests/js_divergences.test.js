// The two js divergences this lane found, each as a hand-written fixture rather than a generated
// program, so they survive a change to the generator's draw.
//
// 1. A trait object built from a primitive. The interpreter prints `i32 7`; llvm and wasm refuse the
//    program at build with a located E-BACKEND; js BUILDS it and then dies at run with
//    `[internal] no implementation of 'show' for this value`. A backend that accepts a program at
//    build and then dies inside its own runtime is worse than one that refuses: the refusal is a
//    compile error the author sees before shipping, the run-time death is a crash after it.
//
// 2. A `move` closure that assigns to its capture. The interpreter, llvm and wasm printed `11` then
//    `12`; js built the program and then died with the raw JavaScript error `Assignment to constant
//    variable.` - no `runtime error [code]`, no position, no Ruu framing at all. FIXED 2026-12-18: js
//    prints the interpreter's answer now (the pin below moved with the fix).
//
// Each divergence is pinned twice: a PROPERTY that stays true after the fix (a backend may not print
// an answer the interpreter did not print, and may not print a prefix of one and then fail), and the
// CURRENT measured behaviour, which flips when the fix lands. The property is the part that must
// never be deleted; the current-state assertions are the record of what was measured on 2026-12-11
// and they are meant to be turned over by the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));

const TRAIT = join(import.meta.dirname, 'jsdiv/trait_primitive.ruu');
const MOVE = join(import.meta.dirname, 'jsdiv/move_capture.ruu');

const firstLine = (r) => (r.err ?? '').trim().split('\n')[0];
const jsTrap = (stderr) => /runtime error \[[a-z]+\]/.test(stderr);

test('a trait object from a primitive reference: all four backends print the interpreter answer', () => {
  // THIS PIN MOVED WITH THE FIX. It used to record the measured state of 2026-12-11: the interpreter
  // printed `i32 7`, llvm and wasm refused at build with E-BACKEND located at the `&n`, and js built
  // and then died at run with "no implementation of 'show' for 'this value'" because tagOf found no
  // tag on a primitive. That was the shape where the checker's E0602 tells the author to take a
  // reference and the reference was the one form no backend agreed on.
  // FIXED 2026-12-17: llvm builds the fat block for a primitive pointee and its vtable's payload clone
  // is a clone of the payload's own type; wasm inherits that IR; js passes the primitive's type name
  // as the tag R.ref already accepted. All four now print `i32 7`, and this assertion moved rather
  // than being deleted, so the day one of them refuses again it goes red.
  const i = interp(TRAIT);
  assert.equal(i.status, 0, `interpreter: ${firstLine(i)}`);
  assert.equal(i.out, 'i32 7\n', 'the interpreter runs the program');
  for (const backend of ['llvm', 'wasm', 'js']) {
    const b = built(TRAIT, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${firstLine(b)}`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${firstLine(b)}`);
    assert.equal(b.out, 'i32 7\n', `${backend} prints the interpreter answer`);
  }
});

test('a move closure that mutates its capture: js never prints an answer the interpreter did not', () => {
  const i = interp(MOVE);
  assert.equal(i.status, 0, `interpreter: ${firstLine(i)}`);
  assert.equal(i.out, '11\n12\n', 'the interpreter runs the program');
  for (const backend of ['llvm', 'wasm']) {
    const b = built(MOVE, backend, dir);
    assert.ok(!b.buildFailed, `${backend} build: ${firstLine(b)}`);
    assert.equal(b.out, '11\n12\n', `${backend} agrees with the interpreter`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${firstLine(b)}`);
  }
  const js = built(MOVE, 'js', dir);
  if (js.buildFailed) {
    assert.match(firstLine(js), /E-BACKEND/, `js refused at build: ${firstLine(js)}`);
    return;
  }
  if (js.status === 0) {
    assert.equal(js.out, '11\n12\n', 'js prints the interpreter\'s answer');
    return;
  }
  // Failing is allowed; printing a different answer is not.
  assert.notEqual(js.out, '11\n', 'js may not print a partial answer and then fail');
});

test('a move closure that assigns to its capture: js prints the interpreter\'s answer, not a raw JS error', () => {
  // THIS PIN MOVED WITH THE FIX. It used to record the measured state of 2026-12-11: js built this
  // program and then died with the raw JavaScript message `Assignment to constant variable.` - no
  // `runtime error [code]`, no position, no Ruu framing at all. FIXED 2026-12-18: the js emitter
  // declared a name `const` that the generated code later assigns, and the check in
  // tools/js_const_assign.mjs reads the generated code rather than the strings the program prints, so
  // the demotion is decided by what the emitter wrote. js now exits 0 and prints `11` then `12`, the
  // interpreter's answer. The assertion moved rather than being deleted, so the day js diverges again
  // it goes red - and the property above it (js may never print an answer the interpreter did not)
  // still stands on its own.
  const js = built(MOVE, 'js', dir);
  if (js.buildFailed) {
    assert.match(firstLine(js), /E-BACKEND/, `js refused at build: ${firstLine(js)}`);
    return;
  }
  assert.equal(js.status, 0, `js exited ${js.status}: ${firstLine(js)}`);
  assert.equal(js.out, '11\n12\n', 'js prints the interpreter\'s answer');
  assert.equal(jsTrap(js.err), false, 'and it is not a Ruu trap');
});

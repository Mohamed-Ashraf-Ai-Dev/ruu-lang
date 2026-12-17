// The two js divergences this lane found, each as a hand-written fixture rather than a generated
// program, so they survive a change to the generator's draw.
//
// 1. A trait object built from a primitive. The interpreter prints `i32 7`; llvm and wasm refuse the
//    program at build with a located E-BACKEND; js BUILDS it and then dies at run with
//    `[internal] no implementation of 'show' for this value`. A backend that accepts a program at
//    build and then dies inside its own runtime is worse than one that refuses: the refusal is a
//    compile error the author sees before shipping, the run-time death is a crash after it.
//
// 2. A `move` closure that assigns to its capture. The interpreter, llvm and wasm print `11` then
//    `12`; js builds the program and then dies with the raw JavaScript error `Assignment to constant
//    variable.` - no `runtime error [code]`, no position, no Ruu framing at all.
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

test('the raw JavaScript error js gives today is pinned, so a fix turns this over', () => {
  // Measured 2026-12-11: js builds this program, prints nothing, exits 1, and its whole diagnostic is
  // the raw JavaScript message below - no `runtime error [code]`, no position. When js is fixed this
  // assertion fails on purpose and is updated with the fix.
  const js = built(MOVE, 'js', dir);
  if (js.buildFailed) {
    assert.match(firstLine(js), /E-BACKEND/);
    return;
  }
  assert.equal(js.status, 1);
  assert.equal(js.out, '');
  assert.equal(firstLine(js), 'Assignment to constant variable.',
    'the measured diagnostic; it carries no Ruu framing at all');
  assert.equal(jsTrap(js.err), false, 'and it is not a Ruu trap');
});

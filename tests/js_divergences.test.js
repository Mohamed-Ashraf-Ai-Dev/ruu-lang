// The two js divergences this lane found, each as a hand-written fixture rather than a generated
// program, so they survive a change to the generator's draw.
//
// 1. A trait object built from a primitive. The interpreter prints `i32 7`; llvm and wasm refuse the
//    program at build with a located E-BACKEND; js used to BUILD it and then die at run with
//    `[internal] no implementation of 'show' for this value`. A backend that accepts a program at
//    build and then dies inside its own runtime is worse than one that refuses: the refusal is a
//    compile error the author sees before shipping, the run-time death is a crash after it.
//    FIXED on js: the reference now carries the primitive's own name, so the `Show|int32` row the
//    backend already built is the row dispatch finds, and js prints the interpreter's answer. The
//    struct case beside it (trait_struct.ruu) is the negative case and must keep running everywhere.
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

test('a trait object from a primitive: the interpreter runs it, llvm and wasm refuse it, js agrees with the interpreter', () => {
  const i = interp(TRAIT);
  assert.equal(i.status, 0, `interpreter: ${firstLine(i)}`);
  assert.equal(i.out, 'i32 7\n', 'the interpreter runs the program');

  // The refusal is located at the `&n` that builds the trait object, and the position is read out of
  // the fixture: a comment added above it would otherwise report a position mismatch when the
  // position is right.
  const lines = readFileSync(TRAIT, 'utf8').split('\n');
  const line = lines.findIndex((l) => l.includes('describe(&n)')) + 1;
  const column = lines[line - 1].indexOf('&n)') + 1;
  for (const backend of ['llvm', 'wasm']) {
    const b = built(TRAIT, backend, dir);
    assert.ok(b.buildFailed, `${backend} must refuse this program at build`);
    assert.match(firstLine(b), new RegExp(`${line}:${column}: error\\[E-BACKEND\\]`),
      `${backend} refuses it at the trait object, located: ${firstLine(b)}`);
  }

  // js used to die here at run; it now prints the interpreter's answer. Both the old refusal and
  // the new agreement are allowed by the property above, so this asserts the stronger of the two
  // when js accepts the program, and still accepts a located build refusal if js ever withdraws.
  const js = built(TRAIT, 'js', dir);
  if (js.buildFailed) {
    assert.match(firstLine(js), /E-BACKEND/, `js refused at build: ${firstLine(js)}`);
    return;
  }
  assert.equal(js.status, 0, `js ran the program: ${firstLine(js)}`);
  assert.equal(js.out, i.out, 'js prints the same answer as the interpreter');
});

// THE NEGATIVE CASE, and it is required: a program whose trait object DOES dispatch must still run
// on every backend that accepts it. Without this, "fix the primitive case" could be satisfied by
// refusing trait objects generally, and the test above would not notice.
test('a trait object from a struct still dispatches on every backend', () => {
  const STRUCT = join(import.meta.dirname, 'jsdiv/trait_struct.ruu');
  const i = interp(STRUCT);
  assert.equal(i.status, 0, `interpreter: ${firstLine(i)}`);
  assert.equal(i.out, 'widget 5\n', 'the interpreter runs the program');
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = built(STRUCT, backend, dir);
    assert.ok(!b.buildFailed, `${backend} accepts it: ${firstLine(b)}`);
    assert.equal(b.status, 0, `${backend} exited ${b.status}: ${firstLine(b)}`);
    assert.equal(b.out, i.out, `${backend} prints the interpreter's answer`);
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

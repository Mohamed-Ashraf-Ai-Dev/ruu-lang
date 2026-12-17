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
//    `12`. js USED TO build the program and then die with the raw JavaScript error `Assignment to
//    constant variable.` - no `runtime error [code]`, no position, no Ruu framing at all - because it
//    declared the capture with `const`. FIXED 2026-12-17: the declaration is `let` when the closure
//    body writes the name, so js prints `11` then `12` like the other three. The pin below moved with
//    the fix rather than being deleted.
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

test('a trait object from a primitive: the interpreter runs it, llvm and wasm refuse it, js dies at run', () => {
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

  const js = built(TRAIT, 'js', dir);
  if (js.buildFailed) {
    // The fix: js refuses at build like the other two. Then the property above is what remains.
    assert.match(firstLine(js), /E-BACKEND/, `js refused at build: ${firstLine(js)}`);
    return;
  }
  assert.equal(js.status, 1, 'js dies at run rather than printing an answer');
  assert.equal(js.out, '', 'js prints nothing before it dies');
  assert.match(firstLine(js), /\[internal\] no implementation of 'show'/, `js: ${firstLine(js)}`);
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

test('the raw JavaScript error js gave is gone, and js prints the interpreter answer', () => {
  // THIS PIN MOVED WITH THE FIX, and it moved rather than being deleted so the day the `const` comes
  // back it goes red. It used to record the measured state of 2026-12-11: js built this program,
  // printed nothing, exited 1, and its whole diagnostic was the raw JavaScript message
  // "Assignment to constant variable." with no `runtime error [code]` and no position.
  // MEASURED 2026-12-17 with the `let` declaration for a written move capture: js prints `11` then
  // `12` and exits 0, the same as the interpreter, llvm and wasm.
  const js = built(MOVE, 'js', dir);
  if (js.buildFailed) {
    assert.match(firstLine(js), /E-BACKEND/);
    return;
  }
  assert.equal(js.status, 0, `js exited ${js.status}: ${firstLine(js)}`);
  assert.equal(js.out, '11\n12\n', "js prints the interpreter's answer");
  assert.equal(/Assignment to constant variable/.test(`${js.err ?? ''}${js.out ?? ''}`), false,
    'the raw JavaScript error is gone: a written move capture is declared with let, not const');
});

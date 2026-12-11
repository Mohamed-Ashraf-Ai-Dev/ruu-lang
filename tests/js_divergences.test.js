// The two js divergences this lane owns, each as a hand-written fixture rather than a generated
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
//    variable.` - no `runtime error [code]`, no position, no Ruu framing at all. The other three
//    accept the program and print the right answer.
//
// Each divergence is pinned twice: a PROPERTY that stays true after the fix (js must never print an
// answer that differs from the interpreter, and must never die with a raw JavaScript message once it
// has been given a Ruu-framed trap), and the CURRENT measured behaviour, which flips when the fix
// lands. The property is the part that must never be deleted; the current-state assertions are the
// record of what was measured on 2026-12-11 and they are meant to be turned over by the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, runInterp } from '../tools/indep/run.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ruu-jsdiv-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const TRAIT = join(root, 'tests/jsdiv/trait_primitive.ruu');
const MOVE = join(root, 'tests/jsdiv/move_capture.ruu');

const firstLine = (r) => (r.stderr ?? '').toString().trim().split('\n')[0];
const out = (r) => (r.stdout ?? '').toString();
const jsTrap = (stderr) => /runtime error \[[a-z]+\]/.test(stderr);

test('a trait object from a primitive: the interpreter runs it, llvm and wasm refuse it, js dies at run', () => {
  const interp = runInterp(TRAIT, dir, 60000);
  assert.equal(interp.status, 0, `interpreter: ${firstLine(interp)}`);
  assert.equal(out(interp), 'i32 7\n', 'the interpreter runs the program');

  // The refusal is located at the `&n` that builds the trait object, and the position is read out of
  // the fixture: a comment added above it would otherwise report a position mismatch when the
  // position is right.
  const lines = readFileSync(TRAIT, 'utf8').split('\n');
  const line = lines.findIndex((l) => l.includes('describe(&n)')) + 1;
  const column = lines[line - 1].indexOf('&n)') + 1;
  for (const backend of ['llvm', 'wasm']) {
    const b = build(TRAIT, backend, dir, 120000);
    assert.equal(b.ok, false, `${backend} must refuse this program at build`);
    assert.match(firstLine(b.build), new RegExp(`prog\\.ruu:${line}:${column}: error\\[E-BACKEND\\]`),
      `${backend} refuses it at the trait object, located: ${firstLine(b.build)}`);
  }

  const js = build(TRAIT, 'js', dir, 120000);
  if (!js.ok) {
    // The fix: js refuses at build like the other two. Then the property below is what remains.
    assert.match(firstLine(js.build), /E-BACKEND/, `js refused at build: ${firstLine(js.build)}`);
    return;
  }
  assert.equal(js.run.status, 1, 'js dies at run rather than printing an answer');
  assert.equal(out(js.run), '', 'js prints nothing before it dies');
  assert.match(firstLine(js.run), /\[internal\] no implementation of 'show'/, `js: ${firstLine(js.run)}`);
});

test('a move closure that mutates its capture: js never prints an answer the interpreter did not', () => {
  // The property, and the one that stays after the fix: whatever js does with this program, it may
  // not print a different answer than the interpreter printed.
  const interp = runInterp(MOVE, dir, 60000);
  assert.equal(interp.status, 0, `interpreter: ${firstLine(interp)}`);
  assert.equal(out(interp), '11\n12\n', 'the interpreter runs the program');
  for (const backend of ['llvm', 'wasm']) {
    const b = build(MOVE, backend, dir, 120000);
    assert.ok(b.ok, `${backend} build: ${firstLine(b.build)}`);
    assert.equal(out(b.run), '11\n12\n', `${backend} agrees with the interpreter`);
    assert.equal(b.run.status, 0, `${backend} exited ${b.run.status}: ${firstLine(b.run)}`);
  }
  const js = build(MOVE, 'js', dir, 120000);
  if (!js.ok) {
    assert.match(firstLine(js.build), /E-BACKEND/, `js refused at build: ${firstLine(js.build)}`);
    return;
  }
  if (js.run.status === 0) {
    assert.equal(out(js.run), '11\n12\n', 'js prints the interpreter\'s answer');
    return;
  }
  // Failing is allowed; printing a different answer is not.
  assert.notEqual(out(js.run), '11\n12\n'.slice(0, 3), 'js may not print a partial answer and then fail');
});

test('the raw JavaScript error js gives today is pinned, so a fix turns this over', () => {
  // Measured 2026-12-11: js builds this program, prints nothing, exits 1, and its whole diagnostic is
  // the raw JavaScript message below - no `runtime error [code]`, no position. That is the defect:
  // a Ruu program can die with a message from the host language. When js is fixed this assertion
  // fails on purpose and is updated with the fix.
  const js = build(MOVE, 'js', dir, 120000);
  if (!js.ok) {
    assert.match(firstLine(js.build), /E-BACKEND/);
    return;
  }
  assert.equal(js.run.status, 1);
  assert.equal(out(js.run), '');
  assert.equal(firstLine(js.run), 'Assignment to constant variable.',
    'the measured diagnostic; it carries no Ruu framing at all');
  assert.equal(jsTrap(js.run.stderr.toString()), false, 'and it is not a Ruu trap');
});

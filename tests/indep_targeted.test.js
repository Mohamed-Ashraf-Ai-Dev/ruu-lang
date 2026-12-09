// Independent testing: hand-authored programs that reach the property which makes a construct
// risky, rather than merely containing it.
//
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// The generator counts coverage as presence: an i128 program that adds small numbers has
// exercised i128 the way `let x = 1` exercises the type system. These four programs are written
// by hand, independent of the generator, so the four units the generator was dropping for a
// while - i128, contractfail, closure, closurecap - are tested at the property that matters:
// i128 at the boundary where it overflows, a contract that actually fails, a closure that
// mutates a captured variable and outlives the call that made it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInterp, build } from '../tools/indep/run.mjs';

const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error('RUU_ZIG is not set, so the llvm and wasm lanes cannot run; set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine that cannot have zig');
})();

const dir = mkdtempSync(join(tmpdir(), 'ruu-indep-t-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function interp(name, src) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const r = runInterp(f, dir, 60000);
  return { f, r, out: r.stdout.toString('utf8') };
}

// The largest int128, printed, then one more, which must trap. A small-number i128 program would
// not reach the property that makes the unit risky.
test('int128 at its boundary: prints the maximum, then traps on overflow on every backend', () => {
  const { f, r, out } = interp('i128', [
    'fn main() {',
    '  let big: int128 = 170141183460469231731687303715884105727;',
    '  print(to_string(big));',
    '  print(to_string(big + 1));',
    '}',
    '',
  ].join('\n'));
  assert.equal(out, '170141183460469231731687303715884105727\n');
  assert.match(r.stderr.toString('utf8'), /runtime error \[overflow\].*does not fit in int128/);
  if (!HAVE_ZIG) return;
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} build: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(b.run.stdout.toString('utf8'), out, `${backend} printed a different int128 boundary result`);
    assert.match(b.run.stderr.toString('utf8'), /overflow/, `${backend} did not report the overflow`);
  }
});

// A contract that actually fails, after a call that satisfies it, so the pin is about the trap
// and not about the presence of a require clause.
test('a failing contract traps with its message on every backend', () => {
  const { f, r, out } = interp('contract', [
    'fn withdraw(balance: int64, amount: int64) -> int64',
    '  require amount <= balance',
    '{',
    '  return balance - amount;',
    '}',
    'fn main() {',
    '  print(to_string(withdraw(100, 40)));',
    '  print(to_string(withdraw(100, 140)));',
    '}',
    '',
  ].join('\n'));
  assert.equal(out, '60\n');
  assert.match(r.stderr.toString('utf8'), /runtime error \[contract\] precondition failed in 'withdraw'/);
  if (!HAVE_ZIG) return;
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} build: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(b.run.stdout.toString('utf8'), out, `${backend} printed different output before the contract trap`);
    assert.match(b.run.stderr.toString('utf8'), /precondition failed/, `${backend} did not report the contract failure`);
  }
});

// A closure that captures a mutable local and is mutated across calls, in the frame that made it.
test('a closure mutating its captured variable agrees on all four backends', () => {
  const { f, out } = interp('closure-ref', [
    'fn main() {',
    '  var acc: int64 = 10;',
    '  let f = || { acc += 1; return acc; };',
    '  print(to_string(f()));',
    '  print(to_string(f()));',
    '}',
    '',
  ].join('\n'));
  assert.equal(out, '11\n12\n');
  if (!HAVE_ZIG) return;
  for (const backend of ['js', 'llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} build: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(b.run.stdout.toString('utf8'), out, `${backend} disagrees on a closure that mutates its capture`);
    assert.equal(b.run.status, 0, `${backend} exited ${b.run.status}: ${b.run.stderr}`);
  }
});

// A `move` closure that assigns to its captured variable. The interpreter, llvm and wasm print
// 11 then 12. js today builds the program and then dies with the raw JavaScript error
// "Assignment to constant variable." - a backend defect, filed and routed, not fixed here. So js
// is pinned as a property: it must either match the interpreter or fail without printing a
// different answer. That pin stays green when js is fixed and goes red if js ever prints
// something wrong instead.
const MOVE_MUTATES = [
  'fn main() {',
  '  var acc: int64 = 10;',
  '  let f = move || { acc += 1; return acc; };',
  '  print(to_string(f()));',
  '  print(to_string(f()));',
  '}',
  '',
].join('\n');

test('a move closure that mutates its capture agrees on the interpreter, llvm and wasm', () => {
  const { f, out } = interp('closure-move', MOVE_MUTATES);
  assert.equal(out, '11\n12\n');
  if (!HAVE_ZIG) return;
  for (const backend of ['llvm', 'wasm']) {
    const b = build(f, backend, dir, 60000);
    assert.equal(b.ok, true, `${backend} build: ${b.build?.stderr?.split('\n')[0]}`);
    assert.equal(b.run.stdout.toString('utf8'), out, `${backend} disagrees on a move closure that mutates its capture`);
  }
});

test('js never prints a different answer for a move closure that mutates its capture', () => {
  const { f, out } = interp('closure-move-js', MOVE_MUTATES);
  const b = build(f, 'js', dir, 60000);
  if (!b.ok) {
    assert.match(b.build.stderr, /E-BACKEND/);
    return;
  }
  const printed = b.run.stdout.toString('utf8');
  if (b.run.status !== 0) {
    // Today: js stops with "Assignment to constant variable." and prints nothing.
    assert.equal(printed, '', `js failed at run time but printed first: ${JSON.stringify(printed)}`);
    return;
  }
  assert.equal(printed, out, 'js printed a different answer for a move closure that mutates its capture');
});

'use strict';
// The integer casts used to compile to one out-of-line ruu_rt_cast call per cast site, which cost
// about 15 ns each and made an `as` on a hot path the most expensive thing in a loop. They are now
// inline: same-width and widening casts emit no code, and a narrowing cast is an inline range check
// with the runtime reached only when the value does not fit.
//
// What must not change is the diagnostic on the failure edge, so the first case pins it verbatim.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUU = path.join(HERE, '..', 'bin', 'ruu.js');

// These cases run the built program, so they need the llvm toolchain. Like tests/_fourway.js, a
// missing toolchain fails the case with the reason instead of skipping it quietly.
function zigPath() {
  if (process.env.RUU_ZIG) return process.env.RUU_ZIG;
  try { return llvmInternals.findZig(); } catch { return null; }
}
const ZIG = zigPath();
const NO_ZIG = 'RUU_ZIG is not set and no zig was found: set RUU_ZIG to a zig binary to run the llvm lane';

function buildAndRun(src) {
  assert.ok(ZIG, NO_ZIG);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-cast-'));
  const file = path.join(dir, 'p.ruu');
  fs.writeFileSync(file, src);
  const out = path.join(dir, 'out');
  execFileSync(process.execPath, [RUU, 'build', '--backend=llvm', '--cap=args', `--out=${out}`, file], { stdio: 'pipe', env: { ...process.env, RUU_ZIG: ZIG } });
  try {
    const stdout = execFileSync(path.join(out, 'program'), { stdio: 'pipe', encoding: 'utf8' });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

test('a narrowing cast that does not fit reports the same overflow message, with its line and column', () => {
  const r = buildAndRun([
    'fn narrow(x: int64) -> int64 {',
    '  let small = x as int8;',
    '  return small as int64;',
    '}',
    'fn main() {',
    '  print(to_string(narrow(300)));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /p\.ruu:2:17: runtime error \[overflow\] integer overflow: 300 does not fit in int8/);
});

test('a narrowing cast in range passes the value through', () => {
  const r = buildAndRun([
    'fn narrow(x: int64) -> int64 {',
    '  let small = x as int8;',
    '  return small as int64;',
    '}',
    'fn main() {',
    '  print(to_string(narrow(100)));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '100');
});

test('same-width signedness casts keep the bits, both directions', () => {
  const r = buildAndRun([
    'fn main() {',
    '  let a: int64 = 7;',
    '  let u = a as uint64;',
    '  let b = u as int64;',
    '  print(to_string(b));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '7');
});

test('an unsigned narrowing cast still refuses a negative value with the message the program wrote', () => {
  const r = buildAndRun([
    'fn narrow(x: int64) -> int64 {',
    '  let u = x as uint8;',
    '  return u as int64;',
    '}',
    'fn main() {',
    '  print(to_string(narrow(0 - 5)));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /runtime error \[overflow\] integer overflow: -5 does not fit in uint8/);
});

test('uint64 max does not fit int64: the same-width signedness cast keeps its range check', () => {
  const r = buildAndRun([
    'fn main() {',
    '  let big: uint64 = 18446744073709551615;',
    '  print(to_string(big as int64));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 1, 'the largest uint64 must not pass as -1');
  assert.match(r.stderr, /runtime error \[overflow\] integer overflow: 18446744073709551615 does not fit in int64/);
});

test('a uint64 that does fit int64 passes through', () => {
  const r = buildAndRun([
    'fn main() {',
    '  let u: uint64 = 9000000000;',
    '  print(to_string(u as int64));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), '9000000000');
});

test('int32 to uint32 refuses a negative value', () => {
  const r = buildAndRun([
    'fn main() {',
    '  let x: int32 = 0 - 5;',
    '  print(to_string(x as uint32));',
    '}',
    '',
  ].join('\n'));
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /runtime error \[overflow\] integer overflow: -5 does not fit in uint32/);
});

// The compiler must never branch on a condition it did not compute. This is the check itself, driven
// with a body that does the wrong thing, so the guard has a negative control rather than only a
// green corpus.

test('the branch-condition check refuses a br on an undefined register', () => {
  const header = 'define i64 @f(i64 %a0) {';
  const bad = ['entry:', '  %t1 = icmp slt i64 %a0, 0', '  br i1 %t2, label %x, label %y', 'x:', '  ret i64 0', 'y:', '  ret i64 1'].join('\n');
  assert.throws(() => llvmInternals.assertBranchConditionsDefined(header, bad), /br on the undefined condition %t2/);
});

test('the branch-condition check accepts a br on a computed register and on a parameter', () => {
  const header = 'define i1 @f(i1 %a0) {';
  const good = ['entry:', '  %t1 = icmp slt i64 1, 0', '  br i1 %t1, label %x, label %y', 'x:', '  br i1 %a0, label %z, label %z', 'y:', '  ret i1 false', 'z:', '  ret i1 true'].join('\n');
  assert.doesNotThrow(() => llvmInternals.assertBranchConditionsDefined(header, good));
});

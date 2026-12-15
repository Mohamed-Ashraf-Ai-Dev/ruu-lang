// A fn type may promise that a parameter is borrowed: `fn(borrow string) -> int32`. The call site acts
// on that promise by freeing the argument after the call, so the promise is a memory-safety claim, and
// a claim nobody checks is a use after free waiting to happen. It is PROVED against the value's own
// body or the program is refused - never trusted.
//
// The two refusals below are the point of the file. A closure that keeps the string, and a named
// function that stores it, both fit `fn(borrow string) -> int32` by their parameter list; both would
// leave the caller freeing a block the callee still points at. Neither is a crash the tests would
// notice at run time, which is why the check has to be a build error with the parameter named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fnborrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

let n = 0;
const build = (src) => {
  n += 1;
  const file = join(dir, `p${n}.ruu`);
  writeFileSync(file, src);
  return spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${join(dir, `o${n}`)}`], { encoding: 'utf8' });
};

// A closure that stores its parameter: the caller would free a block the closure still points at.
test('a closure that keeps the parameter cannot claim it is borrowed', () => {
  const b = build(`
fn main() {
  var kept: Vec<string> = Vec::new();
  let f: fn(borrow string) -> int32 = |s: string| { kept.push(s); 0 };
  print(to_string(f("a" + "b")));
}`);
  assert.notEqual(b.status, 0, 'the build must fail');
  assert.match(b.stderr, /E0713/);
  assert.match(b.stderr, /parameter 1 \('s'\)/);
});

// A named function that stores its parameter into a global: the same hazard, a different body.
test('a named function that keeps the parameter cannot claim it is borrowed', () => {
  const b = build(`
var store: Vec<string> = Vec::new();
fn keeper(s: string) -> int32 { store.push(s); return 0; }
fn main() { let f: fn(borrow string) -> int32 = keeper; print(to_string(f("a" + "b"))); }`);
  assert.notEqual(b.status, 0, 'the build must fail');
  assert.match(b.stderr, /E0713/);
  assert.match(b.stderr, /parameter 1 \('s'\)/);
});

// The positive controls: the promise is proved where it holds, for both shapes.
test('a named function that only reads the parameter can be promised as borrowed', () => {
  const b = build(`
fn takes(s: string) -> int32 { return len(s) as int32; }
fn main() { let f: fn(borrow string) -> int32 = takes; print(to_string(f("a" + "b"))); }`);
  assert.equal(b.status, 0, b.stderr);
});

test('a closure that only reads the parameter can be promised as borrowed', () => {
  const b = build(`
fn main() { let f: fn(borrow string) -> int32 = |s: string| len(s) as int32; print(to_string(f("a" + "b"))); }`);
  assert.equal(b.status, 0, b.stderr);
});

// Absence means keeps: a type with no marker promises nothing, so a keeping closure is allowed.
test('a fn type with no borrow marker may be given a closure that keeps', () => {
  const b = build(`
fn main() {
  var kept: Vec<string> = Vec::new();
  let f: fn(string) -> int32 = |s: string| { kept.push(s); 0 };
  print(to_string(f("a" + "b")));
}`);
  assert.equal(b.status, 0, b.stderr);
});

// A value whose body the compiler cannot see cannot be proved, so it is refused rather than trusted.
test('a value whose body is not visible cannot claim a borrowed parameter', () => {
  const b = build(`
fn takes(s: string) -> int32 { return len(s) as int32; }
fn pick(a: fn(borrow string) -> int32, b: fn(borrow string) -> int32, which: bool) -> fn(borrow string) -> int32 {
  if which { return a; }
  return b;
}
fn main() { let g: fn(borrow string) -> int32 = takes; let f: fn(borrow string) -> int32 = pick(g, g, true); print(to_string(f("a" + "b"))); }`);
  assert.notEqual(b.status, 0, 'the build must fail');
  assert.match(b.stderr, /E0713/);
});

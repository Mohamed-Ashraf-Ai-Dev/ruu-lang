// A Vec fits a window parameter: `fn sum(xs: [int64])` takes a `Vec<int64>` without the caller
// building a second Vec of the right shape.
//
// Two things had to be true for that to be safe, and both are what this test pins.
//
// FIRST, THE ARGUMENT IS BORROWED, NOT MOVED. The window parameter is a view of the caller's
// buffer, so passing a Vec to one must leave the Vec usable: before the ownership pass knew about
// windows, `sum(v)` moved `v` and the second call in the same function was E0701 "already moved".
//
// SECOND, THE WINDOW SURVIVES BEING PASSED ON. The path that broke inside the previous fix was a
// window handed to a second function - the call site cloned it, and a clone sized by a length the
// type does not carry read garbage (34337898512 where 30 was right). So the program here calls
// `chain(v)`, which calls `sum(xs)`, and the numbers only come out if the length travels with the
// buffer.
//
// The numbers are checkable by hand: the Vec holds 4, 5, 6, so len is 3, the sum is 15, and the
// second function adds its 1 for 16; pushing 7 makes the sum 22.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.vec-window-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `fn sum(xs: [int64]) -> int64 {
  var s: int64 = 0;
  var i: uint64 = 0;
  while (i < len(xs)) { s = s + xs[i]; i = i + 1; }
  return s;
}
fn chain(xs: [int64]) -> int64 { return sum(xs) + 1; }
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(4); v.push(5); v.push(6);
  print(to_string(len(v)));
  print(to_string(sum(v)));
  print(to_string(chain(v)));
  v.push(7);
  print(to_string(sum(v)));
}
`;

const WANT = '3\n15\n16\n22';

const WRONG_ELEM = `fn sum(xs: [int64]) -> int64 { return 0; }
fn main() {
  var v: Vec<bytes> = Vec::new();
  v.push(binary::zero(2));
  print(to_string(sum(v)));
}
`;

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('a Vec fits a window parameter on the interpreter, and is not moved by it', () => {
  const p = write('w.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a Vec fits a window parameter on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`w-${backend}.ruu`, PROGRAM);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.stderr, '', r.stderr);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT);
  });
}

test('a Vec of another element type is still refused', () => {
  const p = write('wrong.ruu', WRONG_ELEM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E0200\]/);
});

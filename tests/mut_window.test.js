// A window you can write through: `fn fill(w: &mut [int64])` fills the CALLER's buffer.
//
// A read-only view is half a slice, and the missing half is the one real programs reach for - fill
// this buffer, scale this array in place, write into this chunk. A window you can only read is a
// nicer loop; a window you can write through is how code stops copying.
//
// What this asserts is not that the function returned a new Vec: it is that the caller's Vec holds
// the new numbers afterwards, through a second function, with its length unchanged. The numbers are
// checkable by hand - three elements become 0, 10 and 20, and the length is still 3.
//
// The refusal is asserted too, because it is the rule that makes the write safe: a `&mut` window and
// a read of the same Vec in one call is E0702, refused by the borrow checker that was already there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.mut-window-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `fn fill(w: &mut [int64]) {
  var i: uint64 = 0;
  while (i < len(w)) { w[i] = (i as int64) * 10; i = i + 1; }
}
fn chain(w: &mut [int64]) { fill(w); }
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1); v.push(2); v.push(3);
  chain(&mut v);
  print(to_string(v[0]));
  print(to_string(v[1]));
  print(to_string(v[2]));
  print(to_string(len(v)));
}
`;

const WANT = '0\n10\n20\n3';

const ALIAS = `fn peek(w: &mut [int64], other: &Vec<int64>) -> int64 { return w[0] + (other.len() as int64); }
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  print(to_string(peek(&mut v, &v)));
}
`;

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('a write through a window is visible in the caller, on the interpreter', () => {
  const p = write('w.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a write through a window is visible in the caller on ${backend}`, (t) => {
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

test('a mut window and a read of the same Vec in one call is refused', () => {
  const p = write('alias.ruu', ALIAS);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0, 'the borrow checker accepted a &mut window beside a read of the same Vec');
  assert.match(r.stderr, /error\[E0702\]: cannot borrow 'v' again while it is already borrowed mutably/);
});

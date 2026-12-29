// A `[int64]` parameter is a WINDOW: a borrowed view of an array whose length the callee receives
// as a value, because the type does not carry one. Before this it carried nothing, so the callee's
// bounds check read the length out of the type, `Number(null)` was 0, and every index was out of
// bounds.
//
// THE RED, measured on 9758ec01: this program compiled, printed 6 and 15 on the interpreter and on
// js, and on llvm and wasm aborted with
//
//   runtime error [bounds] index 0 out of bounds for length 0
//
// so a program the checker accepted ran on the two dynamic backends and died on the two a shipped
// app uses. The fix gives a window parameter one hidden length argument and reads it where the
// type used to be asked; wasm comes with llvm because it imports the same emitter.
//
// The numbers are checkable by hand: [1,2,3] sums to 6, [4,5,6] to 15, len is 3, a window passed
// on to a second function adds its 1, and a method's window parameter sums a struct's array to 24.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.window-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const WINDOW = `struct Bag { items: [int64; 3] }
impl Bag {
  fn total(self, xs: [int64]) -> int64 {
    var s: int64 = 0;
    var i: uint64 = 0;
    while (i < len(xs)) { s = s + xs[i]; i = i + 1; }
    return s;
  }
}
fn sum(xs: [int64]) -> int64 {
  var s: int64 = 0;
  var i: uint64 = 0;
  while (i < len(xs)) { s = s + xs[i]; i = i + 1; }
  return s;
}
fn chain(xs: [int64]) -> int64 { return sum(xs) + 1; }
fn main() {
  let a: [int64; 3] = [4, 5, 6];
  print(to_string(sum([1, 2, 3])));
  print(to_string(sum(a)));
  print(to_string(len(a)));
  print(to_string(chain(a)));
  let b = Bag { items: [7, 8, 9] };
  print(to_string(b.total(b.items)));
}
`;

const WANT = '6\n15\n3\n16\n24';

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('a window parameter carries its length on the interpreter', () => {
  const p = write('w.ruu', WINDOW);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a window parameter carries its length on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`w-${backend}.ruu`, WINDOW);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    // On 9758ec01 this line read: runtime error [bounds] index 0 out of bounds for length 0.
    assert.equal(r.stderr, '', r.stderr);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT);
  });
}

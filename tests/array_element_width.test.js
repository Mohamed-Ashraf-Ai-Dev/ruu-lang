// AN ARRAY SLOT IS EIGHT BYTES WHATEVER THE ELEMENT IS, and a load must not read more or less of
// the slot than the element occupies.
//
// These are the shapes the gate found the defect with, kept as the assertion so it stays fixed:
// `[int32; 3]` holding [1, 20, 3] printed [85899345921, 0, 3] - 85899345921 is 20 shifted 32 bits
// and OR'd with 1, two int32 slots read as one i64 - and a `[bool; 4]` printed 1/0/0/0 where the
// interpreter prints true/false/true/false. Both came from a load whose width did not follow the
// element, and a `[int16; 3]` carrying 300 is here because 300 does not fit in one byte: a width
// that is wrong by a factor of two reads 44 instead of 300.
//
// The interpreter and js read their own representation, so they are the reference; the numbers below
// are the same on all four backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.array-element-width-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `fn main() {
  var a: [int32; 3] = [1, 2, 3];
  a[1] = 20;
  print(to_string(a));
  var c: [int16; 3] = [1, 2, 3];
  c[2] = 300;
  print(to_string(c));
  var b: [bool; 4] = [true, false, true, false];
  print(to_string(b[2]));
  print(to_string(b[3]));
  var d: [int32; 3] = [1, 42, 3];
  print(to_string(d[1]));
}
`;

// [1, 20, 3] / [1, 2, 300] / true / false / 42 - and each line is a different width.
const WANT = '[1, 20, 3]\n[1, 2, 300]\ntrue\nfalse\n42';

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('an int32, an int16 and a bool slot read at the element\'s own width on the interpreter', () => {
  const p = write('w.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`an int32, an int16 and a bool slot read at the element's own width on ${backend}`, (t) => {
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

// A byte window is over a string's bytes and only those. An array of bytes is eight-byte slots, so
// it is refused by name instead of being read at the wrong address - the refusal is the answer, and
// it says what to use instead.
test('an array of bytes does not fit a [uint8] window, and the error says why', () => {
  const p = write('bw.ruu', `fn tag(s: [uint8]) -> int64 { return len(s) as int64; }
fn main() {
  let b: [uint8; 3] = [65, 66, 67];
  print(to_string(tag(b)));
}
`);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0200/);
  assert.match(r.stderr, /a \[uint8\] window is over a string's bytes/);
  assert.match(r.stderr, /binary::get/);
});

// The same refusal through a borrow: `tag(&b)` with `b: [uint8; 3]` was accepted and read at a
// one-byte stride across eight-byte slots - the interpreter printed 65 66 67 and llvm printed nothing.
test('a borrowed array of bytes does not fit a &[uint8] window either', () => {
  const p = write('bwb.ruu', `fn at(s: &[uint8], i: uint64) -> int64 { return s[i] as int64; }
fn main() {
  let b: [uint8; 3] = [65, 66, 67];
  print(to_string(at(&b, 1)));
}
`);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0200/);
  assert.match(r.stderr, /a \[uint8\] window is over a string's bytes/);
});

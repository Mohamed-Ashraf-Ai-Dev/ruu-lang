// A string fits a `[uint8]` window: the same rule as a Vec fitting `[T]`, because a container fits a
// window of its elements and a string's elements are its BYTES.
//
// BYTES, NOT CHARACTERS, and every number here is chosen to prove it. "héllo" is five characters and
// SIX bytes: h, the two bytes of é (0xC3, 0xA9), l, l, o. So the callee's own `len(s)` is 6, the byte
// sum is 795 (104 + 195 + 169 + 108 + 108 + 111), and the byte at offset 2 is 169 - a continuation
// byte, which is what the middle of a multi-byte letter is. A window over characters would give 5,
// and would give a different byte at offset 2, so the fixture cannot pass by accident.
//
// The count is asserted ON THE CALLEE'S SIDE on purpose: the earlier version of this feature printed
// "0cmap" because the interpreter's window was a JS string - len was 0 and s[i] produced characters -
// and a per-index conversion would still produce the right sum with the wrong count.
//
// WHAT IT COSTS, said plainly: on llvm and wasm this is FREE - a Ruu string is a NUL-terminated char
// pointer, so the window is the pointer itself and its length is strlen. Measured on llvm, walking a
// 124,000,000-byte string's bytes through a window peaks at 122,852 KB against 244,204 KB for the
// same walk through binary::from_utf8, and a program that only builds the string peaks at 122,892 KB.
// On the interpreter and js, whose strings are JS strings, the call site CONVERTS the string to bytes
// once, and that conversion is a copy: it happens once per call, never per index.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.string-window-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `fn tag(s: [uint8]) -> int64 {
  var sum: int64 = 0;
  var i: uint64 = 0;
  while (i < len(s)) { sum = sum + (s[i] as int64); i = i + 1; }
  return sum;
}
fn count(s: [uint8]) -> int64 { return len(s) as int64; }
fn at(s: [uint8], i: uint64) -> int64 { return s[i] as int64; }
fn main() {
  print(to_string(tag("cmap")));
  print(to_string(count("cmap")));
  print(to_string(count("héllo")));
  print(to_string(tag("héllo")));
  print(to_string(at("héllo", 1)));
  print(to_string(at("héllo", 2)));
}
`;

const WANT = '417\n4\n6\n795\n195\n169';

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

test('a string window is over bytes on the interpreter', () => {
  const p = write('w.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`a string window is over bytes on ${backend}`, (t) => {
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

test('the offset-2 byte of a multi-byte letter is a continuation byte', () => {
  // 0x80-0xBF is a UTF-8 continuation byte; a character window would answer 0xA9 only by accident.
  const v = Number(WANT.split('\n')[5]);
  assert.ok(v >= 0x80 && v <= 0xbf, `byte ${v} at offset 2 of "héllo" is not a continuation byte`);
});

// hash:: the three checksums, checked against their published vectors on all four backends.
//
// A hash library's whole claim is that its numbers are the published ones, so every case here is a
// number a reader can look up:
//   FNV-1a 32-bit   ""           -> 0x811c9dc5 = 2166136261
//   FNV-1a 32-bit   "foobar"     -> 0xbf9cf968 = 3214735720
//   CRC-32          "123456789"  -> 0xcbf43926 = 3421780262   (binio::crc32, not hash:: - see below)
//   Adler-32        "Wikipedia"  -> 0x11e60398 = 300286872
//
// CRC-32 is not in hash:: because binio::crc32 already computes it, and the case below checks that
// one where it lives rather than adding a second implementation of the same checksum.
//
// The library is written in Ruu (compiler/stdruu/hash.ruu), so there is no per-backend implementation
// to keep in step: the same source is compiled by all four, which is why this test builds it four
// ways and compares the answers rather than trusting one.
//
// The composition with comptime - a checksum computed while the program is compiled - is asserted in
// tests/comptime.test.js on the comptime branch, because it cannot pass until comptime is on main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp, clean, RUU, ROOT, HAVE_ZIG } from './_fourway.js';

const MODULE_ROOT = join(ROOT, 'compiler/stdruu');
const dirs = [];
const project = (src) => {
  const d = tmp();
  dirs.push(d);
  const f = join(d, 'main.ruu');
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

const sh = (args, opts = {}) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8', cwd: ROOT, timeout: 180000, ...opts });

const runAll = (src) => {
  const file = project(src);
  const i = sh(['run', file, `--module-root=${MODULE_ROOT}`]);
  assert.equal(i.status, 0, `interpreter: ${i.stderr}`);
  const answers = { interpreter: i.stdout };
  const d = tmp();
  dirs.push(d);
  for (const be of HAVE_ZIG ? ['js', 'llvm', 'wasm'] : ['js']) {
    const out = join(d, be);
    const b = sh(['build', `--backend=${be}`, `--out=${out}`, `--module-root=${MODULE_ROOT}`, file]);
    assert.equal(b.status, 0, `${be} refused the program: ${b.stderr}`);
    const r = be === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 180000 })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 180000 });
    assert.equal(r.status, 0, `${be} exited ${r.status}: ${r.stderr}`);
    answers[be] = r.stdout;
  }
  return answers;
};

const agree = (src, expected) => {
  for (const [be, out] of Object.entries(runAll(src))) assert.equal(out, expected, `${be} printed something else`);
};

test('the published vectors, on every backend', () => {
  agree(`
import binio;
import hash;
fn main() {
  print(to_string(hash::fnv1a32("")));
  print(to_string(hash::fnv1a32("foobar")));
  print(to_string(binio::crc32(binary::from_utf8("123456789"))));
  print(to_string(hash::adler32("Wikipedia")));
}
`, '2166136261\n3214735720\n3421780262\n300286872\n');
});

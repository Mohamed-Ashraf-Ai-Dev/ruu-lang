// The unit of every index in the std library, asserted where the two units disagree.
//
// docs/INDEX-UNITS.md lists which unit each family counts; a list of sentences is not a guard, because
// on 17 Dec two defects were exactly a sentence that said the wrong unit while the code did the right
// thing (or the reverse). Every line below is true under ONE unit and false under the other: the
// subject has non-ASCII in it, so the byte count and the code-point count are different numbers.
// tests/units/index_units.ruu prints them; this asserts them on each backend separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixture = new URL('./units/index_units.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-units-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECTED =
  'boundaries 0 1 3 4\n' +                                    // code points; bytes would be 0 1 9 10
  'clusters 3 code_points 4 bytes 10\n' +
  'slice_code_points=[🇪🇬] chars 2 bytes 8\n' +                 // string::slice counts code points
  'slice_bytes=[🇪🇬] bytes 8\n' +                              // binary::slice counts bytes
  'u32_le_at_byte_1 2861015024\n' +                           // binio takes a byte offset
  'find_ignore_case 3\n';                                     // casefold answers a code point index

function build(backend, name) {
  const out = join(dir, name);
  const env = { ...process.env, RUU_ZIG: ZIG ?? '' };
  const b = spawnSync(process.execPath, [ruu, 'build', fixture, `--backend=${backend}`, `--out=${out}`], { env, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${backend} build failed:\n${b.stdout}\n${b.stderr}`);
  const entry = backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs');
  const r = backend === 'llvm'
    ? spawnSync(entry, [], { env, encoding: 'utf8', timeout: 120000 })
    : spawnSync(process.execPath, [entry], { env, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, `${backend} run failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

test('the units are the ones the code counts, on llvm', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  assert.equal(build('llvm', 'units-llvm'), EXPECTED);
});

test('the same lines on the interpreter, where the same pure-Ruu modules run', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', fixture], { encoding: 'utf8', timeout: 300000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, EXPECTED);
});

test('the same lines on the js backend', () => {
  assert.equal(build('js', 'units-js'), EXPECTED);
});

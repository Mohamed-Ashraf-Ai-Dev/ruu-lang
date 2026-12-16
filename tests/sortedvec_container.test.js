// The sorted associative array runs on all four backends and gives the same answers on each. A container that
// works on the interpreter and refuses on llvm is the defect this library spent a day removing, so
// the test builds every backend and compares the bytes rather than trusting one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const fixture = new URL('./fixtures/map/sortedvec_basics.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-sortedvec-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const env = { ...process.env, ...(ZIG ? { RUU_ZIG: ZIG } : {}) };
const interp = spawnSync(process.execPath, [ruu, 'run', fixture], { encoding: 'utf8', env });
const expected = interp.stdout;

test('the interpreter answers the fixture', () => {
  assert.equal(interp.status, 0, interp.stderr);
  assert.match(expected, /^len 3$/m);
  assert.match(expected, /^a 10$/m, 'a put on an existing key replaces it and returns the old value');
  assert.match(expected, /^zz none$/m, 'a missing key is none, not a trap');
  assert.match(expected, /^keys \[a, b, c\]$/m, 'keys come back in order');
  assert.match(expected, /^f one$/m, 'a float64 key works, which the built-in Map cannot hold');
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`${backend} answers the same bytes as the interpreter`, { skip: backend !== 'js' && !ZIG ? 'zig is not available' : false }, () => {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', `--backend=${backend}`, `--out=${out}`, fixture], { encoding: 'utf8', env, timeout: 180000 });
    assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
    const run = backend === 'llvm'
      ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' })
      : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, expected, `${backend} must print the same bytes as the interpreter`);
  });
}

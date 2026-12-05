// fmath boundary sweep: every entry point of compiler/stdruu/fmath.ruu at the edges a caller
// actually hits -- signed zeros, the smallest and largest finite doubles, overflow, underflow,
// NaN, the infinities, and the values where a naive implementation flips sign.
//
// tests/stdruu/fmath_bounds.ruu carries the expected double for each of its 921 checks and
// compares bit for bit (NaN equals NaN, the zero signs are compared), so a change of behaviour
// fails the test instead of drifting quietly. It runs on the interpreter, js, llvm and wasm and
// the output must be identical on all four.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fbounds-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const nativeOk = getBackend('llvm').available().ok;
const NOISE = /\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g;

function build(backend) {
  const out = join(dir, `bounds-${backend}`);
  const b = ruu('build', 'tests/stdruu/fmath_bounds.ruu', `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: () => ruu('run', 'tests/stdruu/fmath_bounds.ruu'),
  js: () => spawnSync(process.execPath, [join(build('js'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
  llvm: () => spawnSync(join(build('llvm'), 'program'), { encoding: 'utf8', maxBuffer: 1 << 28 }),
  wasm: () => spawnSync(process.execPath, ['--no-warnings', join(build('wasm'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
};
const BACKENDS = ['interp', 'js', 'llvm', 'wasm'];
const skipFor = (b) => ((b === 'llvm' || b === 'wasm') && !nativeOk ? 'no zig' : false);
const seen = new Map();

for (const b of BACKENDS) {
  test(`fmath_bounds on ${b}`, { skip: skipFor(b) }, () => {
    const r = runners[b]();
    assert.equal(r.stderr.replace(NOISE, ''), '');
    assert.equal(r.status, 0, r.stdout);
    const out = r.stdout.trim();
    assert.match(out, /^ALL PASS \d+$/);
    if (!seen.has('interp')) { seen.set('interp', out); return; }
    assert.equal(out, seen.get('interp'), `output differs on ${b}`);
  });
}

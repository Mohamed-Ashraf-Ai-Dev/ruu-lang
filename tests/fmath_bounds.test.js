// fmath, two ways:
//
// tests/stdruu/fmath_bounds.ruu sweeps every entry point at the edges a caller actually hits --
// signed zeros, the smallest and largest finite doubles, overflow, underflow, NaN, the infinities,
// and the values where a naive implementation flips sign. Each of its 921 checks carries the
// expected double and compares bit for bit (NaN equals NaN, the zero signs are compared), so a
// change of behaviour fails the test instead of drifting quietly.
//
// tests/stdruu/fmath_props.ruu checks identities that must hold whatever the input is: sin^2 +
// cos^2 is 1, sin is odd and cos even, atan2(sin, cos) is the angle, exp and log undo each other,
// wrap stays in range and differs from its input by whole widths, lerp and inverse_lerp undo each
// other, the hyperbolic and inverse hyperbolic pairs undo each other, and asin + acos is pi/2.
//
// Both run on the interpreter, js, llvm and wasm, and the output must be identical on all four.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-fbounds-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', timeout: 170000, maxBuffer: 1 << 28 });
const NOISE = /\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g;

function build(name, backend) {
  const out = join(dir, `${name}-${backend}`);
  const b = ruu('build', `tests/stdruu/${name}.ruu`, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr);
  return out;
}
const runners = {
  interp: (name) => ruu('run', `tests/stdruu/${name}.ruu`),
  js: (name) => spawnSync(process.execPath, [join(build(name, 'js'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
  llvm: (name) => spawnSync(join(build(name, 'llvm'), 'program'), { encoding: 'utf8', maxBuffer: 1 << 28 }),
  wasm: (name) => spawnSync(process.execPath, ['--no-warnings', join(build(name, 'wasm'), 'program.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 }),
};
const PROGRAMS = ['fmath_bounds', 'fmath_props'];
const BACKENDS = ['interp', 'js', 'llvm', 'wasm'];
for (const name of PROGRAMS) {
  const seen = new Map();
  for (const b of BACKENDS) {
    test(`${name} on ${b}`, () => {
      const r = runners[b](name);
      assert.equal(r.stderr.replace(NOISE, ''), '');
      assert.equal(r.status, 0, r.stdout);
      const out = r.stdout.trim();
      assert.match(out, /^ALL PASS/);
      if (!seen.has('interp')) { seen.set('interp', out); return; }
      assert.equal(out, seen.get('interp'), `output differs on ${b}`);
    });
  }
}

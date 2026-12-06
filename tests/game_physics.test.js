import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

// std physics (compiler/stdruu/physics.ruu): the full 2D engine. physics_world.ruu,
// physics_joints.ruu and physics_timestep.ruu print one PASS/FAIL line per behaviour and end with
// `FAILS n`; this file
// asserts that n is zero, that every backend produces the same bytes, and measures the cost of a
// pile of boxes per body count.
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);
const PROGS = ['physics_world.ruu', 'physics_joints.ruu', 'physics_timestep.ruu'];
const skipNative = (backend) => backend !== 'js' && !HAVE_ZIG && 'RUU_ZIG is not set';

for (const prog of PROGS) {
  test(`${prog}: every check passes (interpreter)`, () => {
    const r = interp(P(prog));
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^FAILS 0$/m, r.out);
    assert.ok(!/^FAIL /m.test(r.out), r.out);
    assert.ok((r.out.match(/^PASS /gm) || []).length >= 15, r.out);
  });

  for (const backend of ['js', 'llvm', 'wasm']) {
    test(`${prog} on ${backend} matches the interpreter byte for byte`, { skip: skipNative(backend) }, () => {
      const want = interp(P(prog));
      assert.equal(want.status, 0, want.err);
      const got = built(P(prog), backend, dir);
      assert.ok(!got.buildFailed, got.err);
      assert.equal(got.status, 0, got.err);
      assert.equal(got.out, want.out);
    });
  }
}

// The fuzz run keeps its invariant form: every body finite, inside the walls, and under the speed
// cap after 300 steps of a 43-body pile.
test('physics_fuzz: finite, contained, capped (interpreter)', () => {
  const r = interp(P('physics_fuzz.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /nonfinite 0 escaped 0 vmax_ok true/);
});

// The playable demo has to compile for the browser path; it needs a canvas to run, so it is built
// and not executed here.
test('physics_play.ruu builds for js', () => {
  const out = join(dir, 'play');
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=js', `--out=${out}`, join(ROOT, 'examples', 'game', 'physics_play.ruu')], { encoding: 'utf8', cwd: ROOT });
  assert.equal(b.status, 0, b.stderr);
});

// Measured cost: a pile of boxes on a static floor, 60 fixed steps, per body count. The numbers are
// printed so a CI run leaves them in the log; the assertion is only that the run completes and the
// world stays sane, because a timing assertion on shared CI hardware is a flaky test.
function bench(backend, n, steps) {
  const out = join(dir, `bench-${backend}`);
  const b = spawnSync(process.execPath, [RUU, 'build', `--backend=${backend}`, '--cap=args', `--out=${out}`, P('physics_bench.ruu')], { encoding: 'utf8', cwd: ROOT });
  if (b.status !== 0) return { buildFailed: true, err: b.stderr };
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [join(out, 'program.mjs'), String(n), String(steps)], { encoding: 'utf8', cwd: ROOT });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { out: r.stdout, err: r.stderr, status: r.status, ms };
}

test('bench: cost per step on the js backend', () => {
  for (const n of [50, 100]) {
    const r = bench('js', n, 60);
    assert.ok(!r.buildFailed, r.err);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /checksum -?[0-9]/);
    const perStep = r.ms / 60;
    console.log(`js backend, ${n} boxes, 60 steps: ${perStep.toFixed(2)} ms/step (${r.ms.toFixed(0)} ms total)`);
    assert.ok(perStep < 500, `js physics step is far too slow: ${perStep} ms`);
  }
});

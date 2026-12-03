import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';

// std physics2d (compiler/stdruu/physics2d.ruu). BASIC was checked by hand (see the comments in
// tests/game/physics_basic.ruu); the fuzz run asserts invariants.
const BASIC = "fall 2.5 5.0\nrest 9.0 0.0 contacts 1\nbounce true vy -10.0 y 9.0\nswap 0.0 4.0\ninelastic 0.75 0.75\nstatic false false\nrefused -1 -1 -1 -1\nsetters false false false true\ndt false false false true\ncapped 10000.0 -10000.0 510005.0 -499995.0\nremove true false false count 2 next 2\nstale 0.0 false\nmin rest 0.0 9.0 10.0\norder 0.0 9.0\n";
const FUZZ = "steps 300 bodies 43 nonfinite 0 escaped 0 vmax_ok true\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);

test('physics basics (interpreter)', () => {
  const r = interp(P('physics_basic.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, BASIC);
});

test('physics fuzz: finite, capped, contained (interpreter)', () => {
  const r = interp(P('physics_fuzz.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, FUZZ);
  assert.match(r.out, / nonfinite 0 escaped 0 vmax_ok true\n$/);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  for (const prog of ['physics_basic.ruu', 'physics_fuzz.ruu', '../../examples/game/physics_demo.ruu']) {
    test(`${prog.split('/').pop()} on ${backend} matches the interpreter byte for byte`, { skip: backend !== 'js' && !HAVE_ZIG && 'RUU_ZIG is not set' }, () => {
      const file = P(prog);
      const want = interp(file);
      assert.equal(want.status, 0, want.err);
      const got = built(file, backend, dir);
      assert.ok(!got.buildFailed, got.err);
      assert.equal(got.status, 0, got.err);
      assert.equal(got.out, want.out);
    });
  }
}

// Extreme masses, id numbering, wall restitution. Hand checks are in the comments of tests/game/physics_extreme.ruu: light on heavy bounces back at -100, heavy on light gives the light one 200, equal masses swap (also at 1e-300 and 1e300), ids 0 1 2 (no reuse), a wall with e = 0 stops the ball, with e = 1 returns it at +10. The verifier repro (mass 5e-324) is the first line.
const EXTREME = "refused -1 -1 -1 -1 -1 -1\ncount after refusals 0\nlimits 0 1 2 3\nlight on heavy -100.0 0.0 x -0.10000000000000017 1.9\nheavy on light 100.0 200.0 x 0.1 2.1\ntiny pair 0.0 100.0 x -8.326672684688674e-17 2.0\nhuge pair 1.4210854715202004e-14 99.99999999999999 x -8.326672684688674e-17 2.0\nids 0 1 2 removed true alive false true\nwall e=0.0 ball vx 0.0\nwall e=1.0 ball vx 10.0\n";
test('physics_extreme (interpreter)', () => {
  const r = interp(join(ROOT, 'tests', 'game', 'physics_extreme.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, EXTREME);
  assert.ok(!/nan|inf/i.test(r.out));
});
for (const backend of ['js', 'llvm', 'wasm']) {
  test('physics_extreme.ruu on ' + backend + ' matches the interpreter byte for byte', { skip: backend !== 'js' && !HAVE_ZIG && 'RUU_ZIG is not set' }, () => {
    const file = join(ROOT, 'tests', 'game', 'physics_extreme.ruu');
    const want = interp(file);
    const got = built(file, backend, dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}

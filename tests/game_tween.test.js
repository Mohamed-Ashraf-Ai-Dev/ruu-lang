import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// std tween (compiler/stdruu/tween.ruu). BASIC was checked by hand: the easing rows from the
// formulas at p = 0.25, 0.5, 0.75, the timeline from delay 1 + duration 2.
const BASIC = "ease 0 0.0 0.25 0.5 0.75 1.0\nease 1 0.0 0.0625 0.25 0.5625 1.0\nease 2 0.0 0.4375 0.75 0.9375 1.0\nease 3 0.0 0.125 0.5 0.875 1.0\nease 4 0.0 0.015625 0.125 0.421875 1.0\nease 5 0.0 0.578125 0.875 0.984375 1.0\nease 6 0.0 0.0625 0.5 0.9375 1.0\nease 7 0.0 0.15625 0.5 0.84375 1.0\nease 8 0.0 0.47265625 0.765625 0.97265625 1.0\nclamp 0.0 1.0 0.0 1.0 0.3 0.3\nstart 10.0 done false\nin delay true 10.0 progress 0.0\nrunning true 12.5 progress 0.25\nhalf true 17.5\nend false 20.0 done true\npast false 20.0\nreversed 15.0\nrestarted 20.0 false\nzero before 1.0\nzero after 2.0 true\nbad 0.0 true\ndt ignored 0.0 false\ndt ok 2.5\nbig mid 0.0\nbig end 1e+308\nhuge 1.0 true\nsweep bad 0\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);

test('tween basics (interpreter)', () => {
  const r = interp(P('tween_basic.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, BASIC);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  for (const prog of ['tween_basic.ruu', '../../examples/game/tween_demo.ruu']) {
    test(`${prog.split('/').pop()} on ${backend} matches the interpreter byte for byte`, { skip: backend !== 'js' && skipWithoutZig() }, () => {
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

// Huge values, endpoints and signed zero (verifier findings). Hand checks are in the comments of
// tests/game/tween_edge.ruu: delay + duration both DBL_MAX finishes on one huge update, from == to
// == DBL_MAX is exact, and both endpoints keep the sign of zero.
const EDGE = "overflow delay+dur: running false 1.0 p=1.0 done=true\nsecond: running false 1.0 p=1.0 done=true\nhuge delay: running false 10.0 p=1.0 done=true\nfrom=to=max not exact: 0 of 1000\n1 -> 1 not exactly 1: 0 of 1000\nstart from=-0: -0\nend to=-0: -0\nstart -max: -1.7976931348623157e+308\nend max: 1.7976931348623157e+308\nmid: +0\nordinary: 25.0\n";
test('tween edge cases (interpreter)', () => {
  const r = interp(join(ROOT, 'tests', 'game', 'tween_edge.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, EDGE);
  assert.ok(!/nan|inf/i.test(r.out));
});
for (const backend of ['js', 'llvm', 'wasm']) {
  test('tween_edge.ruu on ' + backend + ' matches the interpreter byte for byte', { skip: backend !== 'js' && skipWithoutZig() }, () => {
    const file = join(ROOT, 'tests', 'game', 'tween_edge.ruu');
    const want = interp(file);
    const got = built(file, backend, dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}

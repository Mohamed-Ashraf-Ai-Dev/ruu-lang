import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// std particles (compiler/stdruu/particles.ruu). The arithmetic lines in BASIC were worked out by
// hand (see the comments in tests/game/particles_basic.ruu).
const BASIC = "emit true\nalive 1 x 5.0 y 1.875 vy 5.0 frac 0.5 size 2.0\nafter life 0\norder 2 1.0 3.0\ncap made 3 count 5 emit false\nsame seed true first 18.66603711859434 1.4941620364400463\nranges badspeed 0 badangle 0\nrefused emit falsefalsefalsefalsefalse\nrefused burst 0 0 0 0 ok-edge 5 count 5\ndt falsefalsefalsefalsetrue\nrange read 0.0 0.0 cap 10 1 100000\nlong bad 0 max 199\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);

test('particles basics (interpreter)', () => {
  const r = interp(P('particles_basic.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, BASIC);
  assert.match(r.out, /long bad 0 max \d+\n$/);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  for (const prog of ['particles_basic.ruu', '../../examples/game/particles_demo.ruu']) {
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

// Smallest lifetimes (5e-324): all divisions by life stay finite.
const TINY = "emit true frac 0.0 size 1.0\nupdate true count 0\nburst 5 count 5\nbad 0\nafter update count 0\nlong true frac 0.000001 size 1.000002\n";
test('particles_tiny (interpreter)', () => {
  const r = interp(join(ROOT, 'tests', 'game', 'particles_tiny.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, TINY);
  assert.ok(!/nan|inf/i.test(r.out));
});
for (const backend of ['js', 'llvm', 'wasm']) {
  test('particles_tiny.ruu on ' + backend + ' matches the interpreter byte for byte', { skip: backend !== 'js' && skipWithoutZig() }, () => {
    const file = join(ROOT, 'tests', 'game', 'particles_tiny.ruu');
    const want = interp(file);
    const got = built(file, backend, dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}

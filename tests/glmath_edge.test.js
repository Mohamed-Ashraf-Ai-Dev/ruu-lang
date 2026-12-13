import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// glmath edge cases: NaN, infinity, huge arguments, signed zeros. EXPECT was checked by hand
// against IEEE 754 (atan2 table) and the sin/cos range rule documented in glmath.ruu.
const EXPECT = "sqrt nan NaN\nsqrt inf Infinity\nsqrt -inf 0.0\nsqrt 2 1.4142135623730951\nfloor nan NaN\nfloor inf Infinity\nfloor 1e300 1e+300\nfloor -2.5 -3.0\nfloor 3.7 3.0\nsin nan NaN\nsin inf NaN\nsin 4e18 NaN\nsin 9e18 NaN\ncos 9e18 NaN\nsin 1e9 0.545843462558755\nsin 1 0.8414709848078965\ncos 1 0.5403023058681395\natan nan NaN\natan inf 1.5707963267948966\natan -inf -1.5707963267948966\natan 1 0.7853981633974483\natan2 nan x NaN\natan2 y nan NaN\natan2 inf inf 0.7853981633974483\natan2 inf -inf 2.356194490192345\natan2 -inf inf -0.7853981633974483\natan2 -inf -inf -2.356194490192345\natan2 1 inf 0.0\natan2 1 -inf 3.141592653589793\natan2 -1 -inf -3.141592653589793\natan2 inf 5 1.5707963267948966\natan2 -inf -5 -1.5707963267948966\natan2 -0 -1 -3.141592653589793\natan2 0 -1 3.141592653589793\natan2 0 -0 3.141592653589793\natan2 -0 -0 -3.141592653589793\natan2 0 0 0.0\natan2 1 0 1.5707963267948966\natan2 -1 -1 -2.356194490192345\natan2 1 -1 2.356194490192345\nasin 2 1.5707963267948966\nacos nan NaN\ncos 1e9 0.8378871966829035\ncos -1e9 0.8378871966829035\ncos 999999999 0.9120237895963773\ncos 1000000001 NaN\ntan 1e9 0.6514522058812748\ntan pi/2 Infinity\nsigned zero sqrt -Infinity sin -Infinity tan -Infinity atan -Infinity asin -Infinity sin+0 Infinity\nabs zero Infinity Infinity 3.5 Infinity\nabs nan NaN\nfloor zero -Infinity Infinity -1.0\nrange bad 0\n";
const dir = tmp();
test.after(() => clean(dir));
const F = join(ROOT, 'tests', 'game', 'glmath_edge.ruu');

test('glmath edge cases match IEEE and never trap (interpreter)', () => {
  const r = interp(F);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, EXPECT);
});

for (const backend of ['js', 'llvm', 'wasm']) {
  test(`glmath_edge.ruu on ${backend} matches the interpreter byte for byte`, { skip: backend !== 'js' && skipWithoutZig() }, () => {
    const want = interp(F);
    const got = built(F, backend, dir);
    assert.ok(!got.buildFailed, got.err);
    assert.equal(got.status, 0, got.err);
    assert.equal(got.out, want.out);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { fdPow } from '../std/fdpow.js';

// math::pow_float is defined by fdPow, not by the engine's Math.pow, so a result does not change
// with the node version. These checks keep it a sound power function.
const bases = [0, -0, 1, -1, Infinity, -Infinity, NaN, 5e-324, 2.2250738585072014e-308, 1e-300, 1e300, 1.7976931348623157e308, 2, -2, 0.5, -0.5, 3, -3, 10, 0.1, 7.5, -7.5, Math.E];
const exps = [0, -0, 1, -1, 2, -2, 3, -3, 0.5, -0.5, 1.5, 2.5, Infinity, -Infinity, NaN, 1e10, -1e10, 2147483648, 1e19, 1e300, -1e300, 1024, -1024, 1074, -1074, 1075, -1075, 0.1, 100, -100];

test('fdPow agrees with Math.pow on what is finite, NaN or infinite, for edge inputs', () => {
  for (const b of bases) for (const e of exps) {
    const f = fdPow(b, e), m = Math.pow(b, e);
    assert.equal(Number.isNaN(f), Number.isNaN(m), `${b} ** ${e}`);
    assert.equal(Number.isFinite(f), Number.isFinite(m), `${b} ** ${e}`);
    if (Number.isFinite(f) && f !== m) assert.ok(Math.abs(f - m) <= 2 * Number.EPSILON * Math.abs(m), `${b} ** ${e}: ${f} vs ${m}`);
  }
});

test('fdPow stays within 2 ulp of Math.pow on random inputs and keeps signs and zeros', () => {
  let seed = 99;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 20000; i++) {
    const b = Math.exp((rnd() - 0.5) * 100) * (rnd() < 0.2 ? -1 : 1);
    const e = rnd() < 0.5 ? Math.floor(rnd() * 40) - 20 : rnd() * 20 - 10;
    const f = fdPow(b, e), m = Math.pow(b, e);
    assert.equal(Number.isNaN(f), Number.isNaN(m));
    if (Number.isFinite(m) && m !== 0) assert.ok(Math.abs(f - m) <= 2 * Number.EPSILON * Math.abs(m), `${b} ** ${e}`);
  }
  assert.ok(Object.is(fdPow(-0, 3), -0));
  assert.ok(Object.is(fdPow(-0, 2), 0));
  assert.equal(fdPow(2, 0.5), Math.SQRT2);
  assert.equal(fdPow(0, 0), 1);
  assert.equal(fdPow(NaN, 0), 1);
});

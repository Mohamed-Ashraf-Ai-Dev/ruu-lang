import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// std collide (compiler/stdruu/collide.ruu). CASES was checked by hand against the geometry.
// The oracle program compares every routine with a brute-force or sampled model.
const CASES = "overlap TFTFF\ndegenerate FFFF\nnan inf FFFF\npoint TFFTF\nbox right T 1.0 0.0 2.0\nbox left T -1.0 0.0 2.0\nbox below T 0.0 1.0 3.0\nbox above T 0.0 -1.0 3.0\nbox tie T 1.0 0.0 3.0\nbox inside T -1.0 0.0 3.0\nbox same T 1.0 0.0 10.0\nbox touch F 0.0 0.0 0.0\ncircle T 1.0 0.0 1.0\ncircle diag T 0.6 0.8 0.5\ncircle tangent F 0.0 0.0 0.0\ncircle same T 1.0 0.0 5.0\ncircle zero r F 0.0 0.0 0.0\nbox-circle side T 1.0 0.0 1.0\nbox-circle corner T 0.6 0.8 1.0\nbox-circle corner miss F 0.0 0.0 0.0\nbox-circle inside T 1.0 0.0 4.0\nbox-circle inside tie T -1.0 0.0 6.0\nbox-circle on edge T -1.0 0.0 1.0\nseg through T t=0.25 n=-1.0,0.0\nseg back T t=0.25 n=1.0,0.0\nseg down T t=0.3333333333333333 n=0.0,-1.0\nseg up T t=0.3333333333333333 n=0.0,1.0\nseg short F t=0.0 n=0.0,0.0\nseg ends on face F t=0.0 n=0.0,0.0\nseg ends inside T t=0.9090909090909091 n=-1.0,0.0\nseg start inside T t=0.0 n=0.0,0.0\nseg graze edge F t=0.0 n=0.0,0.0\nseg graze corner F t=0.0 n=0.0,0.0\nseg diag T t=0.25 n=-1.0,0.0\nseg start on face in T t=0.0 n=-1.0,0.0\nseg start on face out F t=0.0 n=0.0,0.0\nseg zero T t=0.0 n=0.0,0.0\nseg zero out F t=0.0 n=0.0,0.0\nseg nan F t=0.0 n=0.0,0.0\ncircle seg T t=0.4 n=-1.0,0.0\ncircle seg off T t=0.4133974596215561 n=-0.8660254037844393,0.5\ncircle seg tangent F t=0.0 n=0.0,0.0\ncircle seg short F t=0.0 n=0.0,0.0\ncircle seg start in T t=0.0 n=0.0,0.0\ncircle seg on edge out F t=0.0 n=0.0,0.0\ncircle seg zero F t=0.0 n=0.0,0.0\nsweep box T t=0.3 n=-1.0,0.0\nsweep box slide F t=0.0 n=0.0,0.0\nsweep box diag T t=0.4 n=-1.0,0.0\nsweep box overlap T t=0.0 n=0.0,0.0\nsweep circles T t=0.35 n=-1.0,0.0\nsweep circle box face T t=0.4 n=-1.0,0.0\nsweep circle box corner T t=0.4292893218813452 n=-0.7071067811865479,-0.7071067811865479\nsweep circle box miss corner T t=0.4133974596215561 n=-0.8660254037844393,-0.5\nsweep circle box top T t=0.4 n=0.0,-1.0\nsweep circle box graze F t=0.0 n=0.0,0.0\npairs 0 1 0 4 0 6 1 6\nno boxes 0\nunion 0.0 -5.0 22.0 15.0\ninter 5.0 6.0 5.0 4.0\ninter none T\nempty hit FFF contains FF circle F\nempty seg F t=0.0 n=0.0,0.0\nempty target F t=0.0 n=0.0,0.0\nempty mover F t=0.0 n=0.0,0.0\nempty circle target F t=0.0 n=0.0,0.0\nempty pairs 2 0 3\nunion keeps empty 10.0 10.0\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);

test('collide cases: overlap, hit, contains, segment, sweep, invalid and non-finite input (interpreter)', () => {
  const r = interp(P('collide_cases.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, CASES);
});

test('collide oracle: no mismatches against brute force and sampling (interpreter)', () => {
  const r = interp(P('collide_oracle.ruu'));
  assert.equal(r.status, 0, r.err);
  const lines = r.out.trim().split('\n');
  assert.equal(lines.length, 9);
  for (const l of lines) {
    assert.match(l, / bad 0\b/);
    if (/unconfirmed/.test(l)) assert.match(l, /unconfirmed 0$/);
  }
});

for (const backend of ['js', 'llvm', 'wasm']) {
  for (const prog of ['collide_cases.ruu', 'collide_oracle.ruu', 'collide_huge.ruu', '../../examples/game/collide_demo.ruu']) {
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

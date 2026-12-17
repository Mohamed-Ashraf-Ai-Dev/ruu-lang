import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, HAVE_ZIG, tmp, clean, interp, built } from './_fourway.js';
import { skipWithoutZig } from './helpers/toolchain.js';

// std scene graph (compiler/stdruu/scene.ruu). The interpreter is the oracle; js, llvm and
// wasm builds must print the same bytes. Expected values in BASIC were worked out by hand.
const BASIC = "fresh 1 true\nids 1 2 3 4\nbad parents -1 -1\nd plain 16.0 21.0\nd scaled 22.0 23.0\nb rotated 10.0 25.0\nd rotated 9.0 26.0\nd angle 1.571\nd back 0.0 0.0\nsingular true\ncycle false self false root false dead parent false\nkids a 2\nmove b under c true\nkids a\nkids c 2\nd after move 6.0 1.0\nparent d 2 valid true\nroot kids 1 3 5 6\nfront a 3 5 6 1\nback f 6 3 5 1\nf front 3 5 1 6\ndraw 3 2 4 5 1 6\ndraw c hidden 5 1 6\nhit overlap 6 edge 5 far edge 6 none -1\nhit after front 5\nhit hidden 6\nhit rotated 6 -1 6 -1\nremove c true again false root false\nstale false false -1 -1\nstale world 0.0 0.0\ncount 4 valid true\nroot fixed false false\nno reuse 7\n";
const NONFINITE = "add nan -1 inf -1 count 2\nrot false false false false false false\nrot ok true\nangle 0.9735361584458028\nothers falsefalsefalsefalsefalsefalse\npos 1.0 0.0\nworld finite true\noverflow read ok true\noverflow hit true\noverflow w2l none\nangle fin true\nbig finite angle 0.5\nlimit true true\nlimit neg true\nover limit false\ntiny 1.0 2.0\nzero none\nnan pt none\nchurn live 4 arena 104\nvalidate true\n";
const dir = tmp();
test.after(() => clean(dir));
const P = (n) => join(ROOT, 'tests', 'game', n);

test('scene basics: transforms, reparent, order, hit testing, stale ids (interpreter)', () => {
  const r = interp(P('scene_basic.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, BASIC);
});

test('scene refuses NaN, infinity and huge angles; overflowed matrices never trap (interpreter)', () => {
  const r = interp(P('scene_nonfinite.ruu'));
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, NONFINITE);
});

for (const seed of [20240229, 7, 1234567, 31337]) {
  test(`scene fuzz against an independent model, seed ${seed} (interpreter)`, () => {
    const f = join(dir, `fuzz-${seed}.ruu`);
    writeFileSync(f, readFileSync(P('scene_fuzz.ruu'), 'utf8').replace('20240229', String(seed)));
    const r = interp(f);
    assert.equal(r.status, 0, r.err);
    assert.match(r.out, /^ops 600 adds \d+ removes \d+\n/);
    assert.match(r.out, /\nbad validate 0 result 0 world 0 kids 0\n/);
    const m = r.out.match(/live (\d+) count (\d+)/);
    assert.equal(m[1], m[2]);
  });
}

for (const backend of ['js', 'llvm', 'wasm']) {
  for (const prog of ['scene_basic.ruu', 'scene_fuzz.ruu', 'scene_nonfinite.ruu', '../../examples/game/scene_demo.ruu']) {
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

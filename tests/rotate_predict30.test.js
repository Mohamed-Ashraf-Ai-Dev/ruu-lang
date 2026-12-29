// The filtered rotate's edge at 30 degrees: the model's prediction against the render, pixel by pixel.
//
// WHY THIS IS THE ACCEPTANCE AND NOT "THE COUNT MOVED OFF 2": a filter that is wrong in a new way also
// moves the distinct-value count. What has to be true is that the value along the edge is the one the
// filter PREDICTS from its own weights and the source pixels - computed in tests/rotate_cases/
// predict30.ruu in doubles, through the sRGB transfer function written out, not read off the render
// and then described.
//
// The tile compares all 1681 destination pixels of a 30 degree rotate into its 41 px bounding box. The
// engine mixes in linear light through two tables; the model raises to 2.4, so a one-step difference
// in one channel is the tables' resolution and is what the assertion allows. A pixel where the model
// and the render disagree by more than one step in a channel is a failure, and the count of those is
// asserted to be zero rather than reported.
//
// It also pins the two ends of the argument: the nearest path into the same destination is still two
// values (white and the background), the filtered one is many, and at the pixel where the filter
// matters most the nearest path would have painted pure white while the render agrees with the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('at 30 degrees every destination pixel is the value the filter model predicts, within one step',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rot-predict-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./rotate_cases/predict30.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, '--cap=args'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  assert.match(out, /bbox30=41/, `a 30 px square at 30 degrees needs a 41 px bounding box, and the tile printed: ${out}`);

  const pred = out.match(/pred pixels=(\d+) maxdelta=(-?\d+) over1perchannel=(\d+)/);
  assert.ok(pred, `no prediction line in: ${out}`);
  assert.equal(Number(pred[1]), 1681, 'the whole 41x41 destination has to be compared, not a sample');
  assert.equal(Number(pred[3]), 0, `every pixel has to be within one step per channel, and ${pred[3]} were not`);
  assert.ok(Number(pred[2]) <= 3, `the summed channel difference must stay inside one step per channel, got ${pred[2]}`);

  const spot = out.match(/spot i=(\d+) j=(\d+) pred=([\d,]+) meas=([\d,]+) nearest=([\d,]+)/);
  assert.ok(spot, `no spot line in: ${out}`);
  assert.equal(spot[3], spot[4],
    `at the pixel where the filter matters most the render must BE the prediction: predicted ${spot[3]}, measured ${spot[4]}`);
  assert.notEqual(spot[3], spot[5],
    'the spot has to be a pixel where nearest and the filter disagree, or it proves nothing about filtering');
  const [pr, pg, pb] = spot[3].split(',').map(Number);
  const [nr, ng, nb] = spot[5].split(',').map(Number);
  assert.ok(Math.abs(pr - nr) + Math.abs(pg - ng) + Math.abs(pb - nb) > 200,
    `the spot's nearest value must be far from the prediction: predicted ${spot[3]}, nearest ${spot[5]}`);

  const dist = out.match(/distinct filt=(\d+) near=(\d+)/);
  assert.ok(dist, `no distinct-value line in: ${out}`);
  const filt = Number(dist[1]);
  const near = Number(dist[2]);
  assert.equal(near, 2, 'the nearest path into the same destination is still two values: white and the background');
  assert.ok(filt > 2, `the filtered path has to carry blends, and it carries ${filt} distinct values`);

  // the two pictures, so the claim can be looked at instead of hashed
  for (const name of ['after.ppm', 'before.ppm']) {
    const p = join(d, name);
    assert.ok(existsSync(p), `${name} was not written`);
    assert.ok(readFileSync(p, 'utf8').startsWith('P3'), `${name} is not a PPM`);
  }
});

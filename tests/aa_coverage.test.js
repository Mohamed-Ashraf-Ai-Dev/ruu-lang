import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { coverage01 } from './helpers/ink.js';

// COVERAGE ON A CURVE IS THE SIGNED DISTANCE AT THE PIXEL CENTRE, AND THIS IS HOW FAR THAT IS FROM THE AREA.
//
// Tile 1 counts 25 and 45 distinct blends on the disc and the ring. That count rises with almost any wrong
// coverage - a renderer putting a quarter of the right coverage in a boundary pixel still produces a long
// list of distinct values - so it cannot tell a correct magnitude from a plausible one. This file grades the
// magnitude: for every pixel the edge passes through, the coverage the canvas holds against the area of that
// pixel that is really inside the circle, computed here by supersampling, so the reference is not the
// rasteriser's own arithmetic.
//
// THE BOUNDS WERE DERIVED BEFORE THIS FILE WAS WRITTEN, not chosen to fit the numbers:
//   - an edge perpendicular to a pixel axis has w = |nx| + |ny| = 1, so the ramp's 0.5 + s is the exact area
//     and only the byte quantisation is left: asserted at 0.005;
//   - for any other angle the ramp returns 0.5 + s where the area is 0.5 + w*s, so the model itself can be
//     wrong by up to 0.125 of a pixel at a straight 45-degree edge (true area 0.5 + delta - delta^2/2 against
//     the ramp's 0.5 + delta, delta = w*s, worst at delta = 0.5): asserted as a ceiling of 0.125;
//   - what the renderer actually does on circles, measured over radii 8 to 64 before this file existed, is
//     0.046: asserted at 0.06, which is the measured figure with room for the byte and a different radius.
// A change that made the ramp worse than the model allows, or that broke the axis case, fails here.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-aa-cov-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const AXIS_TOLERANCE = 0.005;
const MEASURED_TOLERANCE = 0.06;
const MODEL_CEILING = 0.125;
const SAMPLES = 32; // 32x32 per pixel: 1/1024 of a pixel of area resolution against a 1/255 coverage step
const FG = 240, BG = 13; // the probe's fill and background, red channel

// THE DECODE LIVES IN ONE PLACE, tests/helpers/ink.js. This file carried a third copy of the sRGB
// curve, and tests/srgb_decode_sites.test.js correctly counted it as a decoder of sRGB: a measurement
// that re-implements the curve is a decoder whether or not it means to be. It then decoded coverage
// through the sRGB inverse, which was right while the surface blended in linear light and is wrong
// now: coverage is linear in the encoded byte, so the decode is (v - bg) / (fg - bg).
const cov = coverage01;

function build(moduleRoot, shim, name) {
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/aa_coverage/sweep.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', `--module-root=${moduleRoot}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

function makeShim() {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  return shim;
}

// Grade every partial-coverage pixel the probe printed: the analytic area by supersampling, the coverage the
// canvas holds read from the red channel in linear light, and the two compared per radius.
function grade(stdout) {
  const rows = new Map();
  for (const line of stdout.split('\n')) {
    const m = /^r=(\d+) cx=(\d+) x=(\d+) y=(\d+) d=([\d.]+) k=([\d.]+) red=(\d+)$/.exec(line.trim());
    if (!m) continue;
    const r = Number(m[1]);
    if (!rows.has(r)) rows.set(r, { cx: Number(m[2]), px: [] });
    rows.get(r).px.push({ x: Number(m[3]), y: Number(m[4]), red: Number(m[7]) });
  }

  const perRadius = new Map();
  let worst = { e: -1 };
  let worstAxis = { e: -1 };
  for (const [r, { cx, px }] of rows) {
    let rw = { e: -1 };
    for (const p of px) {
      // the renderer's own convention: pixel (x,y)'s centre is (x+0.5, y+0.5) and the disc centre is (cx+0.5, cx+0.5)
      let inside = 0;
      for (let i = 0; i < SAMPLES; i += 1) {
        for (let j = 0; j < SAMPLES; j += 1) {
          const dx = p.x + (i + 0.5) / SAMPLES - (cx + 0.5);
          const dy = p.y + (j + 0.5) / SAMPLES - (cx + 0.5);
          if (dx * dx + dy * dy <= r * r) inside += 1;
        }
      }
      const area = inside / (SAMPLES * SAMPLES);
      const got = cov(p.red, FG, BG);
      const e = Math.abs(got - area);
      if (e > rw.e) rw = { e, r, x: p.x, y: p.y, area, got };
      if (e > worst.e) worst = { e, r, x: p.x, y: p.y, area, got };
      const onAxis = Math.abs(p.x - cx) === 0 || Math.abs(p.y - cx) === 0;
      if (onAxis && e > worstAxis.e) worstAxis = { e, r, x: p.x, y: p.y, area, got };
    }
    perRadius.set(r, rw);
  }
  return { radii: [...rows.keys()].sort((a, b) => a - b), perRadius, worst, worstAxis };
}

test('the AA coverage probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the AA coverage probe cannot run, and a check that cannot run must not report as passed');
});

test('coverage on a curve is exact on the axes and short elsewhere by no more than the model allows', () => {
  const g = grade(build(join(root, 'engine/gpu'), makeShim(), 'sweep'));
  assert.deepEqual(g.radii, [8, 12, 16, 24, 32, 46, 64], 'the sweep covers the radii it declares: ' + g.radii);
  assert.ok(g.worstAxis.e >= 0 && g.worstAxis.e <= AXIS_TOLERANCE,
    `an edge perpendicular to a pixel axis is exact to ${AXIS_TOLERANCE}; worst was ${g.worstAxis.e} at ${JSON.stringify(g.worstAxis)}`);
  assert.ok(g.worst.e <= MEASURED_TOLERANCE,
    `circles stay within ${MEASURED_TOLERANCE} of the area over radii 8..64; worst was ${g.worst.e} at ${JSON.stringify(g.worst)}`);
  assert.ok(g.worst.e <= MODEL_CEILING,
    `nothing may exceed the model's own worst case of ${MODEL_CEILING}; got ${g.worst.e}`);
  for (const r of g.radii) {
    const w = g.perRadius.get(r);
    assert.ok(w.e <= MEASURED_TOLERANCE, `radius ${r} stays within ${MEASURED_TOLERANCE}; worst was ${w.e} at ${JSON.stringify(w)}`);
  }
});

// THE MUTATION IS PART OF THE TEST: the ramp's +0.5 is what puts the pixel centre at the middle of the
// coverage ramp. Dropping it moves the whole boundary half a pixel, and the rule above must reject that.
test('the mutation the rule must catch: a ramp without its half-pixel is rejected', () => {
  const mod = join(dir, 'gpu-mutated');
  cpSync(join(root, 'engine/gpu'), mod, { recursive: true });
  const gfx = join(mod, 'gfx.llvm.ruu');
  const src = readFileSync(gfx, 'utf8');
  const from = '      var k = unit(outer - d + 0.5);';
  assert.equal(src.split(from).length - 1, 1, 'ring() is still the ramp this mutation targets');
  writeFileSync(gfx, src.replace(from, '      var k = unit(outer - d);'));

  const g = grade(build(mod, makeShim(), 'sweep-mutated'));
  assert.ok(g.worst.e > MEASURED_TOLERANCE,
    'a ramp without its half-pixel must be worse than the measured bound; worst was ' + JSON.stringify(g.worst));
});

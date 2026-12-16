// subpixel text position: the pen's fraction reaches the rasteriser, the ink is preserved, and the
// picture moves by the fraction asked for - all three measured, none of them assumed.
//
// WHY THIS TEST EXISTS. The drawing-quality standard lists subpixel text positioning as an axis and
// the reference scene draws it (examples/gfxq/scene8.ruu tile 7, the same string at x + 0, 64, 128
// and 192/256). The scene's sentence said the text "moves by that fraction", which nothing in the
// tree could disagree with. This is the disagreement: the mask key per phase, the ink's mass per
// phase, and the ink's x centroid per phase.
//
// THE UNIT IS THE POINT. The framebuffer holds encoded sRGB and the plot blends in LIGHT, so summing
// raw channel bytes is not a measure of ink: at phase 128 the stem edge lands on a pixel boundary,
// the same coverage sits in fewer, fuller cells, and a raw sum reports 5% of the glyph vanishing and
// the centroid stepping BACKWARDS. In linear light the mass is constant to 0.16% and the centroid is
// monotone. Measured both ways on the same render, 15 Dec 2026; the raw sum is the wrong instrument
// and tile 3 of the reference scene is the tile that says so.
//
// MEASURED ON THIS RENDERER, one glyph "H" at 26px, pen at x + 0/64/128/192 of 256:
//   linear mass    287.43  287.28  287.55  287.10     (0.16% spread)
//   x centroid     48.9315 49.2155 49.4469 49.6915    (+0.284 +0.231 +0.245 for 0.25 each)
//   0.760 px over the four draws for a requested 0.75.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const STEP = 0.25;
const STEPS = [0, 64, 128, 192];
const MASS_TOL = 0.002;
const STEP_TOL = 0.05;

function lin(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

test('subpixel position: the key carries the phase, the ink is preserved and the picture moves by the fraction',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-subpixel-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./subpixel_cases/phases.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, `--module-root=${fonts}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  // cwd is the temp dir: the program writes its PPM through fs::write_text, which is relative to
  // the process's working directory, not to GFX_DIR.
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const keys = [...out.matchAll(/key=(\d+)/g)].map((m) => m[1]);
  assert.equal(keys.length, 4, out);
  assert.equal(new Set(keys).size, 4, `two phases share one mask key, so the cache would answer one phase with another's ink: ${keys.join(', ')}`);

  const ppm = readFileSync(join(d, 'subpixel.ppm'), 'utf8').trim().split(/\s+/);
  assert.equal(ppm[0], 'P3', 'gfx::ppm writes P3');
  const w = Number(ppm[1]), h = Number(ppm[2]);
  const v = ppm.slice(4).map(Number);
  assert.equal(v.length, w * h * 3, 'the PPM payload is w*h*3 channels');
  const lum = new Float64Array(w * h);
  for (let i = 0; i < w * h; i += 1) lum[i] = lin(v[i * 3]) + lin(v[i * 3 + 1]) + lin(v[i * 3 + 2]);

  const runs = [];
  let start = -1;
  for (let y = 0; y < h; y += 1) {
    let any = false;
    for (let x = 0; x < w; x += 1) if (lum[y * w + x] > 0) { any = true; break; }
    if (any && start < 0) start = y;
    if (!any && start >= 0) { runs.push([start, y - 1]); start = -1; }
  }
  if (start >= 0) runs.push([start, h - 1]);
  assert.equal(runs.length, 4, `expected four ink bands, found ${runs.length}: ${JSON.stringify(runs)}`);

  const mass = [], cen = [];
  for (const [y0, y1] of runs) {
    const cols = new Float64Array(w);
    for (let y = y0; y <= y1; y += 1) for (let x = 0; x < w; x += 1) cols[x] += lum[y * w + x];
    let tot = 0, mom = 0;
    for (let x = 0; x < w; x += 1) { tot += cols[x]; mom += x * cols[x]; }
    assert.ok(tot > 0, `band ${y0}..${y1} has no ink`);
    mass.push(tot); cen.push(mom / tot);
  }

  const mean = mass.reduce((a, b2) => a + b2, 0) / 4;
  for (let i = 0; i < 4; i += 1) {
    const dev = Math.abs(mass[i] - mean) / mean;
    assert.ok(dev <= MASS_TOL,
      `phase ${STEPS[i]}/256 changes the glyph's ink by ${(dev * 100).toFixed(2)}%, over ${(MASS_TOL * 100).toFixed(1)}%: mass ${mass.map((m) => m.toFixed(2)).join(' ')} (measured in linear light; a raw byte sum would report this wrongly)`);
  }

  for (let i = 1; i < 4; i += 1) {
    const step = cen[i] - cen[i - 1];
    assert.ok(Math.abs(step - STEP) <= STEP_TOL,
      `the pen moved ${STEP} px from ${STEPS[i - 1]}/256 to ${STEPS[i]}/256 and the ink moved ${step.toFixed(4)} px: centroids ${cen.map((c) => c.toFixed(4)).join(' ')}`);
  }
  const total = cen[3] - cen[0];
  assert.ok(Math.abs(total - 3 * STEP) <= 3 * STEP_TOL,
    `the pen moved ${3 * STEP} px across the four draws and the ink moved ${total.toFixed(4)} px`);
});

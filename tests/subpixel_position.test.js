// subpixel text position: the pen's fraction reaches the rasteriser, the ink is preserved, and the
// picture moves by the fraction asked for - all three measured, none of them assumed.
//
// WHY THIS TEST EXISTS. The drawing-quality standard lists subpixel text positioning as an axis and
// the reference scene draws it (examples/gfxq/scene8.ruu tile 7, the same string at x + 0, 64, 128
// and 192/256). The scene's sentence said the text "moves by that fraction", which nothing in the
// tree could disagree with. This is the disagreement: the mask key per phase, the ink's mass per
// phase, and the ink's x centroid per phase.
//
// THE UNIT IS THE POINT, AND IT MOVED WITH THE SURFACE ON 25 DEC. While the plot mixed coverage in
// linear light, summing raw channel bytes was not a measure of ink: at phase 128 the stem edge lands on
// a pixel boundary, the same coverage sits in fewer, fuller cells, and the raw sum reported 5% of the
// glyph vanishing with the centroid stepping backwards - the linear decode was the right instrument and
// this file used it. The surface now composites coverage in the encoded values it stores, which is what
// a browser does (tests/fixtures/browser_compositing_capture.json), so coverage is linear in the byte
// and the raw sum is now the exact measure; the sRGB inverse is the one that distorts. Same rule as the
// Arabic twin and the two-decode experiment: the unit follows the compositing space, not the file.
//
// MEASURED ON THIS RENDERER, one glyph "H" at 26px, pen at x + 0/32/64/.../256 of 256 - the EIGHTH
// phases, not the quarters. The quarters are the phases a fill that resolves 1/4 px gets exactly right,
// so a probe that draws only those cannot refuse the axis; this file drew only those until 16 Dec 2026,
// which is how tile 7 of the reference scene came to certify it. On the tree before that day the eighth
// phases landed up to 0.111 px from the pen and lost 1.9 per cent of the ink.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const STEP = 0.125;
const STEPS = [0, 32, 64, 96, 128, 160, 192, 224, 256];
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

  // A WHOLE-PIXEL PEN NEEDS NO PHASE MASK: phase 256 is the next integer position, so that draw takes
  // the integer path and prints "mask none" instead of a key. Eight fractional phases, eight keys, one
  // integer draw - and asserting it is what keeps a future collision from hiding behind this one.
  const keys = [...out.matchAll(/key=(\d+)/g)].map((m) => m[1]);
  // The instrument prints "<phase> none" for a draw that took the integer path (mask_dump answers
  // "none" when there is no phase mask to dump).
  const none = (out.match(/^phase \d+ none$/gm) || []).length;
  assert.equal(keys.length, STEPS.length - 1, out);
  assert.equal(none, 1, `exactly one phase - the whole-pixel one - takes the integer path: ${out}`);
  assert.equal(new Set(keys).size, STEPS.length - 1, `two fractional phases share one mask key, so the cache would answer one phase with another's ink: ${keys.join(', ')}`);

  const ppm = readFileSync(join(d, 'subpixel.ppm'), 'utf8').trim().split(/\s+/);
  assert.equal(ppm[0], 'P3', 'gfx::ppm writes P3');
  const w = Number(ppm[1]), h = Number(ppm[2]);
  const v = ppm.slice(4).map(Number);
  assert.equal(v.length, w * h * 3, 'the PPM payload is w*h*3 channels');
  const lum = new Float64Array(w * h);
  // Coverage, not light: the byte the pixel lost is the coverage it was drawn at.
  for (let i = 0; i < w * h; i += 1) lum[i] = v[i * 3] + v[i * 3 + 1] + v[i * 3 + 2];

  const runs = [];
  let start = -1;
  for (let y = 0; y < h; y += 1) {
    let any = false;
    for (let x = 0; x < w; x += 1) if (lum[y * w + x] > 0) { any = true; break; }
    if (any && start < 0) start = y;
    if (!any && start >= 0) { runs.push([start, y - 1]); start = -1; }
  }
  if (start >= 0) runs.push([start, h - 1]);
  assert.equal(runs.length, STEPS.length, `expected one ink band per phase, found ${runs.length}: ${JSON.stringify(runs)}`);

  const mass = [], cen = [];
  for (const [y0, y1] of runs) {
    const cols = new Float64Array(w);
    for (let y = y0; y <= y1; y += 1) for (let x = 0; x < w; x += 1) cols[x] += lum[y * w + x];
    let tot = 0, mom = 0;
    for (let x = 0; x < w; x += 1) { tot += cols[x]; mom += x * cols[x]; }
    assert.ok(tot > 0, `band ${y0}..${y1} has no ink`);
    mass.push(tot); cen.push(mom / tot);
  }

  const mean = mass.reduce((a, b2) => a + b2, 0) / STEPS.length;
  for (let i = 0; i < STEPS.length; i += 1) {
    const dev = Math.abs(mass[i] - mean) / mean;
    assert.ok(dev <= MASS_TOL,
      `phase ${STEPS[i]}/256 changes the glyph's ink by ${(dev * 100).toFixed(2)}%, over ${(MASS_TOL * 100).toFixed(1)}%: mass ${mass.map((m) => m.toFixed(2)).join(' ')} (measured as coverage: the surface composites the encoded values it stores)`);
  }

  for (let i = 1; i < STEPS.length; i += 1) {
    const step = cen[i] - cen[i - 1];
    assert.ok(Math.abs(step - STEP) <= STEP_TOL,
      `the pen moved ${STEP} px from ${STEPS[i - 1]}/256 to ${STEPS[i]}/256 and the ink moved ${step.toFixed(4)} px: centroids ${cen.map((c) => c.toFixed(4)).join(' ')}`);
  }
  const total = cen[STEPS.length - 1] - cen[0];
  const want = (STEPS.length - 1) * STEP;
  assert.ok(Math.abs(total - want) <= (STEPS.length - 1) * STEP_TOL,
    `the pen moved ${want} px across the ${STEPS.length} draws and the ink moved ${total.toFixed(4)} px`);
  console.log('subpixel_position centroid_mpx ' + cen.map((c) => (c * 1000).toFixed(0)).join(' ')
    + ' mass ' + mass.map((m) => m.toFixed(2)).join(' '));
});

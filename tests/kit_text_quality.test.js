// TEXT QUALITY, as a number with a floor. examples/kit-demo-ar/quality.ruu draws one string three
// ways: 15 px (the kit body token at a 360-wide layout - what every kit demo draws), 45 px (the same
// words at the device's own resolution), and 192 px, which downsampled 4x is the truth the small
// ones are held against.
//
// Two numbers come out of it and they are not the same thing:
//   the RASTERISER'S OWN FLOOR  48 px drawn directly, against the 192 px drawing downsampled 4x.
//                               This is how much the rasteriser loses at small size: 3.18 mean.
//   the APP PATH                the 15 px drawing upscaled 3x, against the 45 px drawing. This is
//                               how much the present path loses when a program draws a 360-wide
//                               framebuffer and the platform scales it: 17.00 mean, 26% of the ink.
// The floor is what this test holds. The app path is pinned as a defect: when kit gains a device
// scale the app path becomes the 45 px drawing and that assertion flips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const SHIM = process.env.RUU_SHIMENV || '/tmp/ruu-hostshim-aa5dcd8d5a54ffb6/shim_env.o';
const skip = (!ZIG && 'set RUU_ZIG') || (!existsSync(SHIM) && 'no host shim');

// P3, the format gfx::ppm writes.
function ppm(file) {
  const t = readFileSync(file, 'latin1').split(/\s+/);
  const w = Number(t[1]), h = Number(t[2]);
  const out = new Float32Array(w * h);
  let i = 4;
  for (let k = 0; k < w * h; k += 1) { out[k] = Number(t[i]); i += 3; } // the red channel: the ink is grey
  return { w, h, px: out };
}

// mean |a-b| over the reference's ink box, plus the share of pixels more than 32 off, and the ink
// mass ratio (how much of the reference's ink the other picture kept).
function compare(a, b) {
  let y0 = b.h, y1 = 0, x0 = b.w, x1 = 0;
  for (let y = 0; y < b.h; y += 1) for (let x = 0; x < b.w; x += 1) {
    if (b.px[y * b.w + x] < 250) { if (y < y0) y0 = y; if (y > y1) y1 = y; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  }
  y0 = Math.max(0, y0 - 4); x0 = Math.max(0, x0 - 4);
  y1 = Math.min(b.h - 1, y1 + 4); x1 = Math.min(b.w - 1, x1 + 4);
  let sum = 0, n = 0, over = 0, inkA = 0, inkB = 0;
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const i = y * b.w + x;
    const d = Math.abs(a.px[i] - b.px[i]);
    sum += d; n += 1; if (d > 32) over += 1;
    inkA += 255 - a.px[i]; inkB += 255 - b.px[i];
  }
  return { mean: sum / n, over: (100 * over) / n, ink: inkA / inkB };
}

// 4x4 box average: the 192 px drawing at 48 px, area averaged.
function down4(img) {
  const w = Math.floor(img.w / 4), h = Math.floor(img.h / 4);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0;
    for (let j = 0; j < 4; j += 1) for (let i = 0; i < 4; i += 1) s += img.px[(y * 4 + j) * img.w + (x * 4 + i)];
    out[y * w + x] = s / 16;
  }
  return { w, h, px: out };
}

// 3x nearest, which is what the web present path does at a whole-number ratio, and bilinear for the
// Android shim: both are the same information loss, and the test uses nearest because it is exact.
function up3(img) {
  const w = img.w * 3, h = img.h * 3;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[y * w + x] = img.px[Math.floor(y / 3) * img.w + Math.floor(x / 3)];
  return { w, h, px: out };
}

test('text quality: the rasteriser stays at its floor, and the app path is still the defect', { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-textq-'));
  const root = new URL('..', import.meta.url).pathname;
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/kit-demo-ar/quality.ruu'),
    '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    '--module-root=compiler/stdruu', '--module-root=engine/gpu', '--module-root=examples/kit-demo-ar'],
  { cwd: root, env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { cwd: join(d, 'p'), env: { ...process.env, GFX_DIR: join(d, 'p') } });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));

  const q1 = ppm(join(d, 'p', 'q1.ppm')), q4 = ppm(join(d, 'p', 'q4.ppm'));
  const q15 = ppm(join(d, 'p', 'q15.ppm')), q45 = ppm(join(d, 'p', 'q45.ppm'));

  // the rasteriser at 48 px, against its own 192 px drawing at 48 px
  const floor = compare(q1, down4(q4));
  assert.ok(floor.mean <= 4.0, `the rasteriser's own error at 48 px rose to ${floor.mean.toFixed(2)} mean (floor 4.00, was 3.18)`);
  assert.ok(floor.ink > 0.85, `the rasteriser kept only ${(floor.ink * 100).toFixed(0)}% of the ink at 48 px`);

  // the app path: 15 px drawn at a 360-wide layout, scaled 3x by the present path
  const app = compare(up3(q15), q45);
  assert.ok(app.mean > 10, `the app path now measures ${app.mean.toFixed(2)} mean - if kit gained a device scale, flip this assertion to <= 4.0 and delete the q15 panel`);
  assert.ok(app.ink < 0.85, `the app path kept ${(app.ink * 100).toFixed(0)}% of the ink, so the upscale no longer loses any`);

  console.log(`text quality: rasteriser floor mean ${floor.mean.toFixed(2)} (${floor.over.toFixed(1)}% over 32, ink ${floor.ink.toFixed(3)}); app path mean ${app.mean.toFixed(2)} (${app.over.toFixed(1)}% over 32, ink ${app.ink.toFixed(3)})`);
});

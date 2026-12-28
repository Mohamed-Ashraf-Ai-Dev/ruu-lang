// The present's filter and the resampler's filter are two different mixes, and this file pins BOTH
// pictures so neither can move without the question being asked again.
//
// WHAT IS MEASURED. One fixture, two real instruments:
//   - DEVICE: a 4x4 frame buffer, two red columns then two blue, presented into 12x12 through
//     ruu_gfx_blit_rect_filtered (fb/shim_env.c, reached by an llvm build against the host shim),
//     dumped as PPM. Both filters, so the control is inside the same instrument.
//   - WEB/CANVAS: the same 4x4 picture in a gfx::Canvas, scaled to 12x12 by gfx::blit_scaled_filtered
//     and by gfx::blit_scaled in examples/demo/kitweb/gfx.canvas.ruu, run on the interpreter, dumped
//     through gfx::ppm.
//
// THE NUMBERS, on 138e793b:
//   NEAREST  device and canvas agree at 144 of 144 destination pixels. That is the control: the
//            sampling positions, the weights and the rounding are the same on both sides, so the
//            filtered line below is attributable to the light curve and to nothing else.
//   FILTERED 24 of 144 differ, worst channel delta 72 at (5,0) - device (170, 0, 84), web
//            (213, 0, 156). The device mixes in ENCODED 8-bit channels (fb/shim_env.c, plain integer
//            weights, >>32); the Ruu resampler mixes in LINEAR LIGHT (bilin_channel, lin_of/enc_of).
//
// WHY THE DIFFERENCE IS NOT A BUG IN EITHER AND IS STILL WORTH PINNING. tests/scale_filter.test.js
// states the language's rule for a resample: "resampling is a different question from coverage ...
// mixed in linear light". The present IS a resample and does not follow it. Which of the two is
// right for a present is an OPEN QUESTION - the encoded mix is the fast path, the linear one is the
// better resample, and nothing yet says which makes the better picture on a real photograph at a
// real ratio. This file does not answer it. It holds both numbers still, so that a change on either
// side has to be a decision instead of a drift.
//
// WHEN THIS FILE COMES OFF: when the two agree, by whichever decision - the present moving to
// linear light, or the resampler to encoded - and that decision is the user's, not this lane's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const skip = (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim';

const SRC = 4, DST = 12;
const RED = [255, 0, 0], BLUE = [0, 0, 255];

// The source picture, written into a buffer by both instruments: columns 0-1 red, 2-3 blue.
const COLUMNS = [0xFF0000FF, 0xFF0000FF, 0x0000FFFF, 0x0000FFFF];

function readP6(path) {
  const buf = readFileSync(path);
  const header = buf.subarray(0, 32).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(header);
  assert.ok(m, `PPM header: ${JSON.stringify(header)}`);
  const w = Number(m[1]), h = Number(m[2]);
  const px = buf.subarray(m[0].length);
  assert.equal(px.length, w * h * 3, 'PPM body is w*h*3 bytes');
  return { w, h, at: (x, y) => [px[(y * w + x) * 3], px[(y * w + x) * 3 + 1], px[(y * w + x) * 3 + 2]] };
}

function readP3(path) {
  const t = readFileSync(path, 'utf8').split(/\s+/);
  assert.equal(t[0], 'P3', `gfx::ppm writes P3; this is ${t[0]}`);
  const w = Number(t[1]), h = Number(t[2]);
  const v = t.slice(4).filter((s) => s !== '').map(Number);
  assert.equal(v.length, w * h * 3, 'P3 body is w*h*3 values');
  return { w, h, at: (x, y) => [v[(y * w + x) * 3], v[(y * w + x) * 3 + 1], v[(y * w + x) * 3 + 2]] };
}

// DEVICE: the present through the host shim, both filters.
function devicePresent(dir, linear) {
  const app = join(dir, `dev${linear}.ruu`);
  writeFileSync(app, `extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect_filtered(x: int64, y: int64, w: int64, h: int64, linear: int64) -> int64;
fn main() {
  unsafe { ruu_gfx_fb_init(${SRC}, ${SRC}); }
  var y: int64 = 0;
  while (y < ${SRC}) {
${COLUMNS.map((v, x) => `    unsafe { ruu_gfx_fb_set(${x}, y, ${v}); }`).join('\n')}
    y = y + 1;
  }
  let r = unsafe { ruu_gfx_blit_rect_filtered(0, 0, ${DST}, ${DST}, ${linear}) };
  print("blit=" + to_string(r));
}
`);
  const out = join(dir, `build-dev${linear}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm',
    `--link=${SHIM}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const dump = join(dir, `dev${linear}.ppm`);
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8', timeout: 30000,
    env: { ...process.env, SHIM_W: String(DST), SHIM_H: String(DST), FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  assert.equal(r.stdout.trim(), 'blit=1');
  return readP6(dump);
}

// WEB/CANVAS: the same picture scaled inside a gfx::Canvas by the canvas copy's own resampler.
// The source sits at rows 0-3 and the destination at rows 4-15, because the blit reads and writes
// one buffer and the two must not overlap.
function canvasScale(dir, filtered) {
  const gfx = join(dir, 'gfx.ruu');
  copyFileSync(join(root, 'examples', 'demo', 'kitweb', 'gfx.canvas.ruu'), gfx);
  const app = join(dir, 'scale.ruu');
  writeFileSync(app, `import gfx;
fn main() {
  var a = gfx::new_canvas(${DST}, ${SRC + DST + 4});
  var y: int32 = 0;
  while (y < ${SRC}) {
${COLUMNS.map((v, x) => `    gfx::px_set(&mut a, ${x}, y, ${v});`).join('\n')}
    y = y + 1;
  }
  gfx::${filtered ? 'blit_scaled_filtered' : 'blit_scaled'}(&mut a, 0, 0, ${SRC}, ${SRC}, 0, ${SRC}, ${DST}, ${DST});
  print(gfx::ppm(&a));
}
`);
  const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', app],
    { encoding: 'utf8', timeout: 60000, env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const file = join(dir, `canvas-${filtered ? 'filtered' : 'nearest'}.ppm`);
  writeFileSync(file, r.stdout);
  const img = readP3(file);
  // The destination is the block below the source; read it through a window so the two instruments
  // are compared on the same coordinates.
  return { w: DST, h: DST, at: (x, y) => img.at(x, y + SRC) };
}

function diff(a, b) {
  let n = 0, worst = 0, at = null;
  for (let y = 0; y < DST; y++) {
    for (let x = 0; x < DST; x++) {
      const p = a.at(x, y), q = b.at(x, y);
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(p[k] - q[k])));
      if (d) n++;
      if (d > worst) { worst = d; at = [x, y, p, q]; }
    }
  }
  return { n, worst, at };
}

test('the nearest present and the nearest resample agree, so the filtered line is the light curve',
  { skip }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-present-resample-'));
  test.after(() => rmSync(d, { recursive: true, force: true }));

  const devNear = devicePresent(d, 0);
  const webNear = canvasScale(d, false);
  assert.equal(diff(devNear, webNear).n, 0,
    `nearest: the device present and the canvas resample must agree at all ${DST * DST} pixels - they are the same sampling rule - or the filtered comparison below measures the geometry instead of the mix`);

  const devFilt = devicePresent(d, 1);
  const webFilt = canvasScale(d, true);

  // The exact rows, so a move on either side has to be read and decided rather than absorbed.
  const rowOf = (img, y) => Array.from({ length: DST }, (_, x) => img.at(x, y));
  assert.deepEqual(rowOf(devFilt, 0),
    [RED, RED, RED, RED, RED, [170, 0, 84], [85, 0, 169], BLUE, BLUE, BLUE, BLUE, BLUE],
    'the device present mixes in encoded 8-bit channels; this row is that rule');
  assert.deepEqual(rowOf(webFilt, 0),
    [RED, RED, RED, RED, RED, [213, 0, 156], [156, 0, 213], BLUE, BLUE, BLUE, BLUE, BLUE],
    'the Ruu resampler mixes in linear light; this row is that rule');

  const f = diff(devFilt, webFilt);
  assert.equal(f.n, 24, `the two filtered pictures differ at ${f.n} of ${DST * DST} pixels, not 24`);
  assert.equal(f.worst, 72,
    `the worst channel delta between them is ${f.worst}, not 72 - at ${JSON.stringify(f.at)}`);
  assert.deepEqual([f.at[0], f.at[1]], [5, 0], `the worst pixel moved to ${JSON.stringify(f.at)}`);
});

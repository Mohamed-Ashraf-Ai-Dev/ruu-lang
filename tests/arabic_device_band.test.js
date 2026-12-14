// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shaped Arabic a phone actually painted, against the same frame drawn on the host.
//
// tests/arabic_ink.test.js hashes the host renderer against itself over time: it catches a change,
// not a wrong picture. This is the other half. device.png is a real screencap from the
// android-emulator row (adb exec-out screencap -p, the same file tools/emu.sh:540 leaves in
// shots/arabic.png), and host.png is the host render of examples/android-arabic/main.ruu at the same
// 1080x1200 canvas and the same px. The pair is compared cell by cell, so a shaping change has to
// show up in pixels a phone painted.
//
// THREE PASS CONDITIONS, separate on purpose - a later reader will otherwise collapse them:
//   1. THE METRIC HAS TEETH. At a threshold of 0, the three mutations in "the cell metric has teeth"
//      must be detected on the committed host.png. That threshold never moves, whatever the pair
//      measures, so the metric cannot be quietly blunted to make the pair pass.
//   2. THE PAIR. Per-cell ink difference over the band must not exceed TOLERANCE, and STRUCTURAL
//      disagreements must be zero. Structural zero is not a knob: a missing mark or a moved word
//      trips it (the hamza mutation trips 19 cells), antialiasing noise does not (a one-pixel
//      displacement trips none).
//   3. THE CEILING. TOLERANCE itself must stay under CEILING. Without it a rasteriser change that
//      widened the gap would raise the tolerance and keep the test green instead of going red.
//
// GEOMETRY. The band is y 0..700 of the canvas: the title, the three gfxtext::text lines (91, 63 and
// 42 px) and the shapedraw::draw_rtl line (63 px). It stops at 700 because the app also draws two dim
// bitmap lines at y 760 and y 800 and one of them carries this machine's measured timings - widening
// the band would make the test red for a reason that is not shaping. Measured on the first real capture:
// the two runs at c8d608d4 and 58afec89 differ in exactly one 8x12 box at screen x 198-205, y 905-916,
// which is canvas y 760-771 - the caption's number - and every other pixel of the frame is identical.
// The band ends 60 px above it, and that is what makes a device capture comparable at all.
//
// WHAT THE CAPTURE IS EXPECTED TO BE, written 2026-12-09 before device.png existed, so that a capture
// which disagrees is disagreeing with something rather than being explained afterwards: the app calls
// ruu_gfx_blit(0,0), and docs/ANDROID_PLATFORM.md:784 says the two-argument blit is the 1:1 case, so on a
// 1080x2340 screen the 1080x1200 canvas sits 1:1 anchored at the top with the surface's remaining rows
// below it - area 51.3% of the screenshot, sx = sy = 1, canvas box 1080x1200. The synthetic case this
// locator was proven on is that same shape and passes at cells_diff 0.
//
// WHAT THE FIRST CAPTURE WAS, measured after it landed and against the prediction above: screen 1080x2400
// (not 2340 as assumed), canvas box 1080x1200 at (0,145), sx = sy = 1.0000, aspect 0.9000, area 50.00% of
// the screenshot, all four edges 100% fill. So the prediction held on scale, aspect and 1:1 anchoring and
// was wrong on two details: the screen is 2400 tall, not 2340, which makes the area 50.00% rather than
// 51.3%, and the canvas starts at y = 145 rather than 0 because the app's surface sits below the status
// bar. Both were absorbed by the checks as written, neither needed a threshold moved.
//
// The device capture is a full screen grab, so the canvas is located inside it before the band is
// cropped, and every step of that is checked rather than assumed (locateCanvas): the fill colour
// rgb(16,18,26) must form a rectangle whose four border lines are >=99% fill, whose aspect is
// 1080:1200 within 1.5%, whose area is at least 20% of the screenshot, and whose horizontal and
// vertical scale agree within 1.5%. Any of those failing throws with the measured numbers instead of
// cropping the wrong rectangle. The band is then sampled nearest-neighbour back onto the canvas grid,
// so a scaled emulator surface compares like for like.
//
// TOLERANCE provenance: measured on the pair, not chosen - see the note beside TOLERANCE.
//
// THE GOLDEN KNOWS WHAT IT IS A PICTURE OF. provenance.json records the head it was captured at and the
// sha256 of the two files that decide what that frame IS: the app source and the font module it embeds.
// The pair test checks those first and, if either moved, fails with "re-capture" without comparing a
// single pixel - a stale golden and a rasteriser regression produce the same diff, and only one of them
// is a bug. The shaper (shape.ruu, shapedraw.ruu, gfxtext.ruu) is deliberately NOT in that list: a
// shaper change is the thing this test exists to judge, not a reason to re-capture.
//
// Re-capturing: run the android-emulator workflow at the head to pin, take shots/arabic.png from the
// android-emulator-shots artifact, and replace device.png. Do that whenever the draw block of
// examples/android-arabic/main.ruu changes: this picture is of that frame, at that head.
//
// RE-BASELINING IS A REVIEWED ACT, not an update to get green:
//   1. look at the diff image this test writes when it fails - it names every cell that moved;
//   2. state in one line why the new shapes are the correct ones;
//   3. then move host.png and device.png together in one commit with provenance.json.
// A re-baseline with no stated reason is the failure this design exists to prevent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { decode, encode } from '../tools/webharness/png.mjs';
import { hostShim } from './_shim.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const APP = join(root, 'examples', 'android-arabic', 'main.ruu');
const HOST_PNG = join(here, 'fixtures', 'arabic_band', 'host.png');
const DEVICE_PNG = join(here, 'fixtures', 'arabic_band', 'device.png');
const PROVENANCE = join(here, 'fixtures', 'arabic_band', 'provenance.json');
const FONT_MODULE = join(root, 'examples', 'android-arabic', 'font_data.ruu');

const FILL = [16, 18, 26];          // gfx::rgb(16,18,26), the canvas fill
const CW = 1080, CH = 1200;         // the app's canvas
const BAND = { y0: 0, y1: 700 };    // see GEOMETRY above
const CELL = 4;                     // px per cell: a one-pixel change moves one cell by exactly 1

// TOLERANCE IS A MEASUREMENT WITH A PROVENANCE, not a setting: measured 0 cells over 0 at 4x4 cells across
// the 1080x700 band, device against host, head c8d608d4, run 48290374093, 9 December 2026 - cells_diff 0,
// max_cell_diff 0, structural 0, ink 13073 on both sides. So a one-cell difference in a future run is
// something that changed, not a tolerance that was set too tight.
//
// WHAT THE ZERO DEPENDS ON: the canvas reaching the screen 1:1 with no blending - a nearest-sample blit, no
// resampling, no compositing. That is why the two sides are the same pixels rather than merely similar
// ones. If a scaled or blended presentation ever reaches this capture, zero becomes legitimately wrong:
// change the reason and the number together in a reviewed commit, and raise CEILING in the same one.
// CEILING 0 is not decoration - raising TOLERANCE alone fails the ceiling check, so widening is deliberate.
const TOLERANCE = 0;
const CEILING = 0;

const dir = mkdtempSync(join(tmpdir(), 'ruu-arabic-band-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// ---- the metric -------------------------------------------------------------------------------

// ink: one entry per pixel of the band, 1 when the pixel is not the canvas fill.
function bandMask(img) {
  const m = new Uint8Array(CW * (BAND.y1 - BAND.y0));
  for (let y = BAND.y0; y < BAND.y1; y++) {
    for (let x = 0; x < CW; x++) {
      const o = (y * img.width + x) * 4;
      m[(y - BAND.y0) * CW + x] =
        img.data[o] === FILL[0] && img.data[o + 1] === FILL[1] && img.data[o + 2] === FILL[2] ? 0 : 1;
    }
  }
  return m;
}

// per-cell ink counts
function cellGrid(mask) {
  const h = BAND.y1 - BAND.y0;
  const cw = Math.ceil(CW / CELL), ch = Math.ceil(h / CELL);
  const g = new Int32Array(cw * ch);
  for (let y = 0; y < h; y++) {
    const row = (y / CELL) | 0;
    for (let x = 0; x < CW; x++) if (mask[y * CW + x]) g[row * cw + ((x / CELL) | 0)]++;
  }
  return { g, cw, ch };
}

// The comparison. cells_diff counts cells whose ink count moved at all; over(t) counts cells that
// moved by more than t; structural counts cells occupied in one image and empty in the other with no
// occupied 8-neighbour in the other - i.e. a mark or a glyph that is gone or moved, not an edge that
// landed a pixel differently.
function compareMasks(a, b) {
  const A = cellGrid(a), B = cellGrid(b);
  const { cw, ch } = A;
  let cells_diff = 0, max_cell_diff = 0, structural = 0;
  const over = (t) => {
    let n = 0;
    for (let i = 0; i < cw * ch; i++) if (Math.abs(A.g[i] - B.g[i]) > t) n++;
    return n;
  };
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const d = Math.abs(A.g[j * cw + i] - B.g[j * cw + i]);
      if (d) { cells_diff++; if (d > max_cell_diff) max_cell_diff = d; }
      const oa = A.g[j * cw + i] > 0, ob = B.g[j * cw + i] > 0;
      if (oa === ob) continue;
      const other = oa ? B.g : A.g;
      let near = false;
      for (let dj = -1; dj <= 1 && !near; dj++) {
        for (let di = -1; di <= 1; di++) {
          const jj = j + dj, ii = i + di;
          if (jj >= 0 && jj < ch && ii >= 0 && ii < cw && other[jj * cw + ii] > 0) { near = true; break; }
        }
      }
      if (!near) structural++;
    }
  }
  const ink = (m) => m.reduce((s, v) => s + v, 0);
  return { cells_diff, max_cell_diff, structural, ink_a: ink(a), ink_b: ink(b), over };
}

// ---- the device capture -----------------------------------------------------------------------

// Locate the app's canvas inside a full screen grab. Everything here is a check with a number in the
// message, because cropping the wrong rectangle would compare two unrelated pictures and pass.
//
// The fill test is EQUALITY and must stay equality. Two real captures from a different Ruu app sit at
// (5,7,13) and (18,24,38) against this canvas's (16,18,26) - 11 and 14 levels away, exactly the distance a
// tolerance would swallow. With a tolerance both would have been cropped silently and the comparison would
// have been of two unrelated pictures; with equality both are refused outright.
function locateCanvas(img) {
  const { width: W, height: H, data } = img;
  let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (data[o] === FILL[0] && data[o + 1] === FILL[1] && data[o + 2] === FILL[2]) {
        n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  assert.ok(n > 0, `device.png has no pixel of the canvas fill rgb(${FILL.join(',')}); is this the right screencap?`);
  const isFill = (x, y) => {
    const o = (y * W + x) * 4;
    return data[o] === FILL[0] && data[o + 1] === FILL[1] && data[o + 2] === FILL[2];
  };
  const border = (pts) => {
    let f = 0;
    for (const [x, y] of pts) if (isFill(x, y)) f++;
    return f / pts.length;
  };
  const top = [], bot = [], lef = [], rig = [];
  for (let x = x0; x <= x1; x++) { top.push([x, y0]); bot.push([x, y1]); }
  for (let y = y0; y <= y1; y++) { lef.push([x0, y]); rig.push([x1, y]); }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const sides = { top: border(top), bottom: border(bot), left: border(lef), right: border(rig) };
  for (const [k, v] of Object.entries(sides)) {
    assert.ok(v >= 0.99, `canvas edge ${k} is only ${(v * 100).toFixed(1)}% fill: the fill-colour bounding box (${bw}x${bh} at ${x0},${y0}) is not the app's canvas`);
  }
  const aspect = bw / bh, want = CW / CH;
  assert.ok(Math.abs(aspect - want) / want <= 0.015, `canvas box is ${bw}x${bh}, aspect ${aspect.toFixed(4)} against ${want.toFixed(4)} for a 1080x1200 canvas`);
  assert.ok((bw * bh) / (W * H) >= 0.20, `canvas box covers ${((bw * bh) / (W * H) * 100).toFixed(1)}% of the ${W}x${H} screenshot`);
  const sx = bw / CW, sy = bh / CH;
  assert.ok(Math.abs(sx - sy) / sx <= 0.015, `canvas scale is ${sx.toFixed(4)}x horizontally and ${sy.toFixed(4)}y vertically; the capture is stretched and cannot be compared per cell`);
  // The comparison is per 4x4 cell, so it needs the capture at native size: at 0.5x, nearest-neighbour
  // sampling alone put 792 cells over a tolerance of 1 with a max of 7 (measured on a synthetic
  // half-scale capture of this same frame), which would swamp any rasteriser difference the test
  // exists to see. A screencap of a 1080-wide canvas on a 1080-wide screen is 1:1 by construction.
  assert.ok(Math.abs(sx - 1) <= 0.005, `the canvas is captured at ${sx.toFixed(3)}x, not 1:1; re-capture at native resolution so the ink difference measures the rasterisers, not the resampling`);
  return { x0, y0, sx, sy };
}

// The band of the device capture, sampled nearest-neighbour onto the canvas grid.
function deviceBandMask(img, geo) {
  const h = BAND.y1 - BAND.y0;
  const m = new Uint8Array(CW * h);
  const { width: W, height: H, data } = img;
  for (let cy = BAND.y0; cy < BAND.y1; cy++) {
    for (let cx = 0; cx < CW; cx++) {
      const x = Math.min(W - 1, geo.x0 + Math.floor((cx + 0.5) * geo.sx));
      const y = Math.min(H - 1, geo.y0 + Math.floor((cy + 0.5) * geo.sy));
      const o = (y * W + x) * 4;
      m[(cy - BAND.y0) * CW + cx] =
        data[o] === FILL[0] && data[o + 1] === FILL[1] && data[o + 2] === FILL[2] ? 0 : 1;
    }
  }
  return m;
}

// ---- when it fails, show it -------------------------------------------------------------------

// A count says something moved; a picture says what. On failure the band of each image and a per-cell
// map are written out and their paths printed, so judging a shaper change is a look rather than a
// bisect. Written outside the temp dir the test removes, so the files outlive the run.
function dumpDisagreement(a, b) {
  const out = join(tmpdir(), `ruu-arabic-band-fail-${Date.now()}`);
  mkdirSync(out, { recursive: true });
  const h = BAND.y1 - BAND.y0;
  // encode() reads a 4-byte stride whether it writes RGB or RGBA, so these buffers are RGBA.
  const maskPng = (m) => {
    const d = Buffer.alloc(CW * h * 4, 255);
    for (let i = 0; i < CW * h; i++) {
      const o = i * 4;
      if (m[i]) { d[o] = 240; d[o + 1] = 235; d[o + 2] = 225; } else { d[o] = FILL[0]; d[o + 1] = FILL[1]; d[o + 2] = FILL[2]; }
    }
    return encode({ width: CW, height: h, data: d });
  };
  const A = cellGrid(a), B = cellGrid(b);
  const { cw, ch } = A;
  const SCALE = CELL;
  const map = Buffer.alloc(cw * SCALE * ch * SCALE * 4, 255);
  const put = (x, y, r, g, bl) => { const o = ((y * cw * SCALE) + x) * 4; map[o] = r; map[o + 1] = g; map[o + 2] = bl; };
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const d = Math.abs(A.g[j * cw + i] - B.g[j * cw + i]);
      const oa = A.g[j * cw + i] > 0, ob = B.g[j * cw + i] > 0;
      let colour = [16, 18, 26];
      if (d) colour = d > TOLERANCE ? [220, 60, 60] : [60, 90, 160];
      if (oa !== ob) {
        let near = false;
        const other = oa ? B.g : A.g;
        for (let dj = -1; dj <= 1 && !near; dj++) for (let di = -1; di <= 1; di++) {
          const jj = j + dj, ii = i + di;
          if (jj >= 0 && jj < ch && ii >= 0 && ii < cw && other[jj * cw + ii] > 0) { near = true; break; }
        }
        if (!near) colour = [230, 80, 220];
      }
      for (let yy = 0; yy < SCALE; yy++) for (let xx = 0; xx < SCALE; xx++) put(i * SCALE + xx, j * SCALE + yy, colour[0], colour[1], colour[2]);
    }
  }
  const files = { host: join(out, 'host-band.png'), device: join(out, 'device-band.png'), cells: join(out, 'cells.png') };
  writeFileSync(files.host, maskPng(a));
  writeFileSync(files.device, maskPng(b));
  writeFileSync(files.cells, encode({ width: cw * SCALE, height: ch * SCALE, data: map }));
  return files;
}

// ---- the host render --------------------------------------------------------------------------

function readPpm(path) {
  const fd = openSync(path, 'r');
  const head = Buffer.alloc(64);
  const got = readSync(fd, head, 0, 64, 0);
  closeSync(fd);
  const text = head.subarray(0, got).toString('latin1');
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(text);
  assert.ok(m, `host dump is not a P6 PPM: ${JSON.stringify(text.slice(0, 40))}`);
  const width = +m[1], height = +m[2], skip = m[0].length;
  const raw = readFileSync(path);
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = raw[skip + i * 3];
    data[i * 4 + 1] = raw[skip + i * 3 + 1];
    data[i * 4 + 2] = raw[skip + i * 3 + 2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

// Build the app for the host, run it, and take the frame it blits. The app then sleeps forever, so
// the frame is taken from the dump and the process is killed - it is the app's own draw block, not a
// second copy of it that could drift.
async function renderHostFrame() {
  const shim = hostShim();
  assert.ok(shim, 'the device/host band needs the host shim (zig); its absence fails, it does not skip');
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', APP, '--backend=llvm', `--link=${shim}`, '--module-root=examples/android-arabic', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, 'frame.ppm');
  const child = spawn(join(out, 'program'), [], { env: { ...process.env, FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump, SHIM_W: String(CW), SHIM_H: String(CH) }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let last = -1, stable = 0;
    for (let i = 0; i < 1800; i++) {          // up to 90 s; the dump lands in about a second
      await new Promise((r) => setTimeout(r, 50));
      if (!existsSync(dump)) continue;
      const size = statSync(dump).size;
      if (size > 0 && size === last) { if (++stable >= 2) break; } else stable = 0;
      last = size;
    }
    assert.ok(existsSync(dump) && statSync(dump).size > 0, 'the app never blitted a frame: no host dump to compare');
  } finally {
    child.kill('SIGKILL');
  }
  return readPpm(dump);
}

// ---- 1. the metric has teeth ------------------------------------------------------------------

test('the cell metric has teeth', () => {
  assert.ok(existsSync(HOST_PNG), `${HOST_PNG} is missing`);
  const host = decode(readFileSync(HOST_PNG));
  assert.equal(host.width, CW, 'host.png is not the app canvas width');
  assert.equal(host.height, CH, 'host.png is not the app canvas height');
  const base = bandMask(host);
  const self = compareMasks(base, base);
  assert.equal(self.cells_diff, 0, 'the metric does not read zero on identical images');
  assert.equal(self.structural, 0, 'the metric does not read zero structural on identical images');
  assert.ok(self.ink_a > 10000, `the band has only ${self.ink_a} ink pixels; this is not the app's frame`);

  // a single pixel, in the interior of the px-63 draw_rtl line
  let px = -1, py = -1;
  for (let y = 560; y < 660 && px < 0; y++) {
    for (let x = 800; x < 1040; x++) {
      const i = y * CW + x;
      if (base[i] && base[i - 1] && base[i + 1] && base[i - CW] && base[i + CW]) { px = x; py = y; break; }
    }
  }
  assert.ok(px > 0, 'no interior ink pixel found in the draw_rtl line');
  const one = base.slice(); one[py * CW + px] = 0;
  const onePx = compareMasks(base, one);
  assert.ok(onePx.cells_diff >= 1 && onePx.over(0) >= 1,
    `one flipped pixel at ${px},${py} was not detected: cells_diff ${onePx.cells_diff}, max ${onePx.max_cell_diff}`);

  // the whole draw_rtl line moved one pixel right: caught by the ink grid, not by structure
  const shift = base.slice();
  for (let y = 560; y < 660; y++) {
    for (let x = CW - 1; x > 800; x--) shift[y * CW + x] = base[y * CW + x - 1];
  }
  const moved = compareMasks(base, shift);
  assert.ok(moved.over(0) >= 1, 'a one-pixel displacement of the draw_rtl line was not detected');

  // the hamza above the alef of the px-63 draw_rtl line erased: the failure this artifact exists for
  let top = -1, tx0 = 0, tx1 = 0;
  for (let y = 555; y < 660 && top < 0; y++) {
    for (let x = 800; x < 1040; x++) if (base[y * CW + x]) { top = y; tx0 = tx1 = x; }
    if (top >= 0) for (let x = 800; x < 1040; x++) if (base[top * CW + x]) { if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; }
  }
  assert.ok(top > 0, 'no mark cluster found above the draw_rtl line');
  const drop = base.slice();
  for (let y = top - 1; y <= top + 24; y++) {
    for (let x = tx0 - 12; x <= tx1 + 12; x++) if (y >= 0 && x >= 0 && y < BAND.y1 && x < CW) drop[y * CW + x] = 0;
  }
  const mark = compareMasks(base, drop);
  assert.ok(mark.structural >= 1,
    `erasing the mark at ${tx0}-${tx1},${top} was not seen structurally: cells_diff ${mark.cells_diff}, structural ${mark.structural}`);
  assert.ok(mark.ink_a - mark.ink_b > 50, `erasing the mark moved only ${mark.ink_a - mark.ink_b} ink pixels`);
});

// ---- 2 and 3. the pair, and the ceiling -------------------------------------------------------

test('the device frame and the host frame agree over the shaped band', async () => {
  assert.ok(existsSync(PROVENANCE), `${PROVENANCE} is missing: the golden does not say which frame it is a picture of`);
  const prov = JSON.parse(readFileSync(PROVENANCE, 'utf8'));
  for (const [what, path, want] of [['app source', APP, prov.app_sha256], ['font module', FONT_MODULE, prov.font_sha256]]) {
    const got = createHash('sha256').update(readFileSync(path)).digest('hex');
    assert.equal(got, want,
      `the ${what} changed since this golden was captured at ${prov.captured_head}: re-capture device.png at this head and update provenance.json. Not comparing pixels, because a stale golden and a regression look the same.`);
  }
  assert.ok(existsSync(DEVICE_PNG), `${DEVICE_PNG} is missing: the comparison cannot run without the device capture`);
  // The file is not pinned by hash (the timing caption inside it differs between runs at one head); the
  // shaped band is, so a swapped or re-captured-at-the-wrong-head file is caught without the caption
  // making the golden stale.
  assert.equal(prov.pair.tolerance, TOLERANCE, 'provenance.json records a different tolerance than this test uses');
  assert.equal(prov.pair.ceiling, CEILING, 'provenance.json records a different ceiling than this test uses');
  const device = decode(readFileSync(DEVICE_PNG));
  const geo = locateCanvas(device);
  const devMask = deviceBandMask(device, geo);
  const devHash = createHash('sha256').update(Buffer.from(devMask)).digest('hex');
  assert.equal(devHash, prov.device_band_mask_sha256,
    `the device capture's shaped band is not the one pinned in provenance.json (${devHash}); either this is not the capture the golden was made from, or it was re-captured`);
  const host = await renderHostFrame();
  assert.equal(host.width, CW, `the host render is ${host.width}x${host.height}, not the app canvas`);
  assert.equal(host.height, CH, `the host render is ${host.width}x${host.height}, not the app canvas`);
  const r = compareMasks(bandMask(host), devMask);
  const where = { tolerance: TOLERANCE, ceiling: CEILING, cell: CELL, band: BAND, canvas: geo, ink_host: r.ink_a, ink_device: r.ink_b, cells_diff: r.cells_diff, max_cell_diff: r.max_cell_diff, over_tolerance: r.over(TOLERANCE), structural: r.structural };
  // Printed on every run, pass or fail: the measurement this fixture exists to record.
  console.log('arabic band pair', JSON.stringify(where));
  const bad = r.over(TOLERANCE) !== 0 || r.structural !== 0 || TOLERANCE > CEILING;
  if (bad) {
    const files = dumpDisagreement(bandMask(host), devMask);
    assert.fail(`device and host disagree over the shaped band: ${JSON.stringify(where)}. ` +
      `Pictures: host ${files.host}, device ${files.device}, per-cell map ${files.cells} ` +
      '(red = over tolerance, blue = within it, magenta = a cell with no counterpart within one cell).');
  }
});

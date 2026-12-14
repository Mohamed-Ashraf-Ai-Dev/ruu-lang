// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A glyph coverage mask drawn two ways must be the same picture, pixel for pixel.
//
// Today the app replays a cached glyph mask cell by cell through gfx::plot, because Ruu cannot hand
// C a buffer of coverage bytes; the native path is compiler/backend/fbrow/blend_row.h, the fifth
// copy of the blend and the one every image goes through. That header already drifted from the Ruu
// side once (it stayed on the sRGB lerp while the four Ruu copies moved to light, and an android job
// caught it before any local suite did). This is the measurement that catches the same drift for the
// mask case, and it is useful before the FFI can call blend_row directly and after.
//
// WHAT IT COMPARES: the same 16x16 destination gradient, the same colour, and the same coverage
// formula on both sides - cov(x, y) = (x*37 + y*53) & 255 - drawn
//   (a) in Ruu, cell by cell through gfx::plot into the host seam's framebuffer, dumped as a PPM;
//   (b) in C, one row at a time through ruu_fb_blend_row_impl, printed as text.
// The coverage is computed by the same formula on both sides rather than pasted as a table, so
// there is nothing to drift in the fixture itself.
//
// NO TOLERANCE. It fails on the first differing pixel and reports its coordinates and both values.
// If a difference is ever legitimate - rounding at a half-covered edge, say - the fixture records
// WHICH pixel and WHY, instead of growing a tolerance that would hide the next one.
//
// THAT IT CAN FAIL WAS MEASURED, not assumed. Perturbing one coverage byte on the C side by +64
// makes it report "1 of 256 pixels differ ... at (7,3) the replay has [175,121,46] and the row blend
// has [193,120,42]". Perturbing by +1 makes it PASS, because a 1/255 change in coverage is below the
// resolution of an 8-bit output: a red/green check that perturbs by one would have looked green and
// proved nothing, which is worth knowing before anyone tries to break this test that way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-glyphmask-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const W = 16, H = 16;
const R = 200, G = 120, B = 40;
const skip = !zig || !shim || !existsSync(shim) ? 'no zig to build the C side and the host shim' : false;

// ---- (b) the native path: blend_row.h, one row at a time -------------------------------------
const C_SRC = `#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include "compiler/backend/fbrow/blend_row.h"
#define W ${W}
#define H ${H}
int main(void) {
  static unsigned char fb[W * H * 4];
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    unsigned char* p = fb + (y * W + x) * 4;
    p[0] = (unsigned char)((x * 13 + y * 7) & 255);
    p[1] = (unsigned char)((x * 5 + y * 29) & 255);
    p[2] = (unsigned char)((x * 3 + y * 11) & 255);
    p[3] = 255;
  }
  static unsigned char row[W * 4];
  for (int y = 0; y < H; y++) {
    for (int x = 0; x < W; x++) {
      row[x * 4 + 0] = ${R}; row[x * 4 + 1] = ${G}; row[x * 4 + 2] = ${B};
      row[x * 4 + 3] = (unsigned char)((x * 37 + y * 53) & 255);
    }
    ruu_fb_blend_row_impl(fb, W, H, 0, y, W, row);
  }
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) {
    unsigned char* p = fb + (y * W + x) * 4;
    printf("%d %d %d %d %d\\n", x, y, p[0], p[1], p[2]);
  }
  return 0;
}
`;

function nativePath() {
  const c = join(dir, 'row.c');
  writeFileSync(c, C_SRC);
  const exe = join(dir, 'row');
  const b = spawnSync(zig, ['cc', '-O1', '-I', process.cwd(), c, '-o', exe], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(exe, [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const px = new Map();
  for (const line of r.stdout.trim().split('\n')) {
    const [x, y, rr, gg, bb] = line.split(' ').map(Number);
    px.set(`${x},${y}`, [rr, gg, bb]);
  }
  assert.equal(px.size, W * H, 'the C side printed one line per pixel');
  return px;
}

// ---- (a) the replay path: gfx::plot per cell, through the host seam ---------------------------
const RUU_SRC = `import gfx;

extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect(x: int64, y: int64, w: int64, h: int64) -> int64;

fn main() -> int32 {
  unsafe { ruu_gfx_fb_init(${W}, ${H}); }
  var c = gfx::new_canvas(${W}, ${H});
  var y: int32 = 0;
  while (y < ${H}) {
    var x: int32 = 0;
    while (x < ${W}) {
      let r = (x * 13 + y * 7) & 255;
      let g = (x * 5 + y * 29) & 255;
      let b = (x * 3 + y * 11) & 255;
      unsafe { ruu_gfx_fb_set(x as int64, y as int64, gfx::rgba(r as uint32, g as uint32, b as uint32, 255) as int64); }
      x = x + 1;
    }
    y = y + 1;
  }
  // The replay: one gfx::plot per mask cell, exactly what the app does today.
  let colour = gfx::rgba(${R} as uint32, ${G} as uint32, ${B} as uint32, 255);
  y = 0;
  while (y < ${H}) {
    var x2: int32 = 0;
    while (x2 < ${W}) {
      let cov = (x2 * 37 + y * 53) & 255;
      gfx::plot(&mut c, x2, y, colour, cov as uint32);
      x2 = x2 + 1;
    }
    y = y + 1;
  }
  unsafe { ruu_gfx_blit_rect(0, 0, ${W}, ${H}); }
  return 0;
}
`;

function replayPath() {
  const app = join(dir, 'app');
  mkdirSync(app);
  writeFileSync(join(app, 'ruu.json'), JSON.stringify({
    // The package format wants a path relative to the project root, not an absolute one.
    name: 'glyphmask', version: '1.0.0', entry: 'main.ruu', modules: [relative(app, join(process.cwd(), 'engine/gpu'))],
  }, null, 2));
  writeFileSync(join(app, 'main.ruu'), RUU_SRC);
  const out = join(dir, 'build');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', join(app, 'main.ruu'), '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, 'replay.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8', timeout: 20000,
    env: { ...process.env, SHIM_W: String(W), SHIM_H: String(H), FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  const buf = readFileSync(dump);
  const header = buf.subarray(0, 32).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(header);
  assert.ok(m, `PPM header: ${JSON.stringify(header)}`);
  const w = Number(m[1]), h = Number(m[2]);
  const body = buf.subarray(m[0].length);
  assert.equal(w, W); assert.equal(h, H);
  const px = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    px.set(`${x},${y}`, [body[o], body[o + 1], body[o + 2]]);
  }
  return px;
}

test('a replayed glyph mask and the native row blend are the same picture, pixel for pixel', { skip }, () => {
  const native = nativePath();
  const replay = replayPath();
  const differing = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = replay.get(`${x},${y}`);
    const b = native.get(`${x},${y}`);
    if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) differing.push({ x, y, replay: a, row: b });
  }
  assert.deepEqual(differing.slice(0, 5), [],
    differing.length === 0 ? '' : `${differing.length} of ${W * H} pixels differ between gfx::plot (replay) and ` +
      `blend_row.h (native row). First: at (${differing[0].x},${differing[0].y}) the replay has ` +
      `${JSON.stringify(differing[0].replay)} and the row blend has ${JSON.stringify(differing[0].row)}. ` +
      'A tolerance is how a fifth copy gets to look correct: if a difference is legitimate, record which pixel ' +
      'and why in this test rather than widening it.');
});

// ---- (c) the image path: the mask as an RGBA image through comp::blit_img ---------------------
// This is the leg that answers whether a builtin is needed at all. The app already has a native
// row blend it can reach: comp::blit_img -> img::blit_rect(&img.px, ...), which owns the
// framebuffer on the C side and takes the source pixels as a borrow. If a coverage mask expanded
// to RGBA goes through that path and lands on the same pixels as the replay, then no new FFI and
// no builtin is required to stop replaying masks cell by cell.
const BLIT_SRC = `import gfx;
import comp;

extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect(x: int64, y: int64, w: int64, h: int64) -> int64;

fn main() -> int32 {
  unsafe { ruu_gfx_fb_init(${W}, ${H}); }
  var c = gfx::new_canvas(${W}, ${H});
  var y: int32 = 0;
  while (y < ${H}) {
    var x: int32 = 0;
    while (x < ${W}) {
      let r = (x * 13 + y * 7) & 255;
      let g = (x * 5 + y * 29) & 255;
      let b = (x * 3 + y * 11) & 255;
      unsafe { ruu_gfx_fb_set(x as int64, y as int64, gfx::rgba(r as uint32, g as uint32, b as uint32, 255) as int64); }
      x = x + 1;
    }
    y = y + 1;
  }
  // The mask as an image: colour fixed, coverage as alpha, the same formula as the replay.
  var px: Vec<uint32> = Vec::new();
  y = 0;
  while (y < ${H}) {
    var x3: int32 = 0;
    while (x3 < ${W}) {
      let cov = (x3 * 37 + y * 53) & 255;
      px.push(gfx::rgba(${R} as uint32, ${G} as uint32, ${B} as uint32, cov as uint32));
      x3 = x3 + 1;
    }
    y = y + 1;
  }
  let img = comp::Img { w: ${W}, h: ${H}, px: px };
  comp::blit_img(&mut c, &img, 0, 0);
  unsafe { ruu_gfx_blit_rect(0, 0, ${W}, ${H}); }
  return 0;
}
`;

function programPath(src, tag) {
  const app = join(dir, 'app-' + tag);
  mkdirSync(app);
  writeFileSync(join(app, 'ruu.json'), JSON.stringify({
    name: 'glyphmask' + tag, version: '1.0.0', entry: 'main.ruu', modules: [relative(app, join(process.cwd(), 'engine/gpu'))],
  }, null, 2));
  writeFileSync(join(app, 'main.ruu'), src);
  const out = join(dir, 'build-' + tag);
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', join(app, 'main.ruu'), '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, tag + '.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8', timeout: 20000,
    env: { ...process.env, SHIM_W: String(W), SHIM_H: String(H), FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  const buf = readFileSync(dump);
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(buf.subarray(0, 32).toString('latin1'));
  assert.ok(m, 'PPM header');
  const w = Number(m[1]), h = Number(m[2]);
  const body = buf.subarray(m[0].length);
  const px = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 3;
    px.set(`${x},${y}`, [body[o], body[o + 1], body[o + 2]]);
  }
  return px;
}

test('the mask through the image path is the same picture as the replay, so no builtin is needed', { skip }, () => {
  const replay = programPath(RUU_SRC, 'replay');
  const viaImage = programPath(BLIT_SRC, 'image');
  const differing = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = replay.get(`${x},${y}`);
    const b = viaImage.get(`${x},${y}`);
    if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) differing.push({ x, y, replay: a, image: b });
  }
  assert.deepEqual(differing.slice(0, 5), [],
    differing.length === 0 ? '' : `${differing.length} of ${W * H} pixels differ between the replay and ` +
      `comp::blit_img of the expanded mask. First: at (${differing[0].x},${differing[0].y}) the replay has ` +
      `${JSON.stringify(differing[0].replay)} and the image path has ${JSON.stringify(differing[0].image)}.`);
});

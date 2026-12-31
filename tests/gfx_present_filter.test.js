// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The present's filter, proved in PIXELS rather than by asserting that an argument was passed.
//
// The picture: a 4x4 canvas, two red columns then two blue columns, presented into a 12x12 surface
// at k=3. The two presents are the same geometry and differ only in the filter.
//   - NEAREST: every destination pixel is one of the two source colours. The boundary is a step.
//   - FILTERED: the boundary is a ramp - destination pixels whose red and blue are both between the
//     two source values, which is the anti-aliasing the engine drew surviving the upscale.
// A test that asserted the filter argument was passed would prove the call and not the picture,
// which is the distinction that has cost this programme twice.
//
// The host shim implements both filters with the same source coordinate rule, so the two dumps
// differ in the filter and in nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-present-filter-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function readPpm(path) {
  const buf = readFileSync(path);
  const header = buf.subarray(0, 32).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(header);
  assert.ok(m, `PPM header: ${JSON.stringify(header)}`);
  const w = Number(m[1]), h = Number(m[2]);
  const px = buf.subarray(m[0].length);
  assert.equal(px.length, w * h * 3, 'PPM body is w*h*3 bytes');
  const at = (x, y) => [px[(y * w + x) * 3], px[(y * w + x) * 3 + 1], px[(y * w + x) * 3 + 2]];
  return { w, h, at };
}

// One run: a 4x4 canvas, two red columns then two blue, presented into 12x12 with `call`.
function present(name, call) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, `extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect_filtered(x: int64, y: int64, w: int64, h: int64, linear: int64) -> int64;
fn main() {
  unsafe { ruu_gfx_fb_init(4, 4); }
  var y: int64 = 0;
  while (y < 4) {
    unsafe { ruu_gfx_fb_set(0, y, 0xFF0000FF); }
    unsafe { ruu_gfx_fb_set(1, y, 0xFF0000FF); }
    unsafe { ruu_gfx_fb_set(2, y, 0x0000FFFF); }
    unsafe { ruu_gfx_fb_set(3, y, 0x0000FFFF); }
    y = y + 1;
  }
  let r = unsafe { ${call} };
  print("blit=" + to_string(r));
}
`);
  const out = join(dir, `build-${name}`);
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, `${name}.ppm`);
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, SHIM_W: '12', SHIM_H: '12', FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'blit=1');
  return readPpm(dump);
}

const skip = !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false;
const RED = [255, 0, 0], BLUE = [0, 0, 255];
const isRed = (p) => p[0] === 255 && p[1] === 0 && p[2] === 0;
const isBlue = (p) => p[0] === 0 && p[1] === 0 && p[2] === 255;

test('the filtered present blends at the boundary; the nearest present steps', { skip }, () => {
  const filtered = present('filtered', 'ruu_gfx_blit_rect_filtered(0, 0, 12, 12, 1)');
  const nearest = present('nearest', 'ruu_gfx_blit_rect_filtered(0, 0, 12, 12, 0)');

  // Both presents covered the whole surface, and both keep the two source colours where the canvas
  // is uniform: the left half is red in both, the right half blue in both.
  for (const img of [filtered, nearest]) {
    assert.deepEqual(img.at(0, 0), RED, 'the left edge is the source red');
    assert.deepEqual(img.at(11, 0), BLUE, 'the right edge is the source blue');
    assert.deepEqual(img.at(0, 11), RED, 'and the same on the last row');
    assert.deepEqual(img.at(11, 11), BLUE);
  }

  // NEAREST: not one pixel between the two source colours anywhere on the boundary row.
  const between = [];
  for (let x = 0; x < 12; x++) {
    const p = nearest.at(x, 0);
    assert.ok(isRed(p) || isBlue(p), `nearest keeps a hard step at x=${x}, and ${JSON.stringify(p)} is neither`);
  }

  // FILTERED: the boundary is a ramp, and the ramp runs the right way - red on its left, blue on
  // its right, and the pixels in between carry both channels.
  let ramp = 0;
  for (let x = 0; x < 12; x++) {
    const [r, , b] = filtered.at(x, 0);
    if (r > 0 && r < 255 && b > 0 && b < 255) {
      ramp++;
      between.push({ x, r, b });
    }
  }
  assert.ok(ramp >= 1, `the filtered present must produce at least one blended pixel, and produced ${ramp}`);
  // The ramp runs the way the picture does: red falls and blue rises from left to right. Asserting
  // "the blended pixel is nearer red" would be wrong for the second one, which is nearer blue -
  // the direction of the whole run is the claim, not the side of any single pixel.
  for (let i = 1; i < between.length; i++) {
    assert.ok(between[i].r < between[i - 1].r && between[i].b > between[i - 1].b,
      `the ramp must fall in red and rise in blue: ${JSON.stringify(between)}`);
  }

  // The two presents are different pictures, which is the whole point: same geometry, different
  // filter. If this ever passes with the same dump, the filter is not reaching the sampler.
  let differing = 0;
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const a = filtered.at(x, y), b = nearest.at(x, y);
    if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) differing++;
  }
  assert.ok(differing > 0, 'the filtered and nearest presents must not be the same pixels');
});

// THE WRAPPER IS THE PART A PROGRAM CALLS, so it gets its own case. The two above reach the C seam
// through the extern directly; a program that imports gfx writes `gfx::present_rect(x, y, w, h)` and
// never names ruu_gfx_blit_rect_filtered at all. This builds exactly that program - no extern in the
// source, one import - and requires its picture to be the filtered one, pixel for pixel. It is the
// difference between "the engine has the function" and "a program can reach it", which is the
// question that kept this row open: an unreachable function is invisible to every instrument here,
// and a grep for a symbol name is not a test that a program can call it.
function presentThroughGfx() {
  const app = join(dir, 'via-gfx.ruu');
  writeFileSync(app, `import gfx;

fn main() {
  var c = gfx::new_canvas(4, 4);
  var y: int32 = 0;
  while (y < 4) {
    gfx::px_set(&mut c, 0, y, 0xFF0000FF);
    gfx::px_set(&mut c, 1, y, 0xFF0000FF);
    gfx::px_set(&mut c, 2, y, 0x0000FFFF);
    gfx::px_set(&mut c, 3, y, 0x0000FFFF);
    y = y + 1;
  }
  let r = gfx::present_rect(0, 0, 12, 12);
  print("blit=" + to_string(r));
}
`);
  const out = join(dir, 'build-via-gfx');
  const root = new URL('..', import.meta.url).pathname;
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx',
    `--module-root=${join(root, 'engine/gpu')}`, `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, 'via-gfx.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, SHIM_W: '12', SHIM_H: '12', FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'blit=1');
  return readPpm(dump);
}

test('gfx::present_rect is reachable from a program, and it is the filtered present', { skip }, () => {
  const viaGfx = presentThroughGfx();
  const filtered = present('filtered-for-wrapper', 'ruu_gfx_blit_rect_filtered(0, 0, 12, 12, 1)');
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 12; x++) {
      assert.deepEqual(viaGfx.at(x, y), filtered.at(x, y),
        `gfx::present_rect must draw the filtered picture, and (${x},${y}) differs`);
    }
  }
});

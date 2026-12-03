import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// ruu_gfx_blit_rect(x, y, w, h) presents a CPU canvas into an arbitrary rect on the surface with
// NEAREST sampling: an integer upscale must be pixel-exact, every source pixel an SxS block, no
// blending and no resampling. That is what lets kit-demo show a 360x640 logical screen on a
// 1080x2400 phone, so a wrong filter or a transposed rect would be visible to a user.
//
// The host shim renders the same operation into a surface buffer and dumps it as PPM, so the
// mapping can be checked pixel by pixel here.
const zig = process.env.RUU_ZIG;
const shim = process.env.RUU_SHIMENV;
const dir = mkdtempSync(join(tmpdir(), 'ruu-blitrect-'));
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

test('ruu_gfx_blit_rect scales a canvas by whole pixels into the destination rect', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const app = join(dir, 'blit.ruu');
  // 2x2 canvas with four distinct colours, presented into the whole 4x4 surface.
  writeFileSync(app, `extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect(x: int64, y: int64, w: int64, h: int64) -> int64;
fn main() {
  let init = unsafe { ruu_gfx_fb_init(2, 2) };
  unsafe { ruu_gfx_fb_set(0, 0, 0xFF0000FF); }
  unsafe { ruu_gfx_fb_set(1, 0, 0x00FF00FF); }
  unsafe { ruu_gfx_fb_set(0, 1, 0x0000FFFF); }
  unsafe { ruu_gfx_fb_set(1, 1, 0xFFFFFFFF); }
  let r = unsafe { ruu_gfx_blit_rect(0, 0, 4, 4) };
  print("init=" + to_string(init) + " blit=" + to_string(r));
}
`);
  const out = join(dir, 'build');
  const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, 'surface.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, SHIM_W: '4', SHIM_H: '4', FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'init=1 blit=1');
  const img = readPpm(dump);
  assert.equal(img.w, 4);
  assert.equal(img.h, 4);
  const RED = [255, 0, 0], GREEN = [0, 255, 0], BLUE = [0, 0, 255], WHITE = [255, 255, 255];
  // source (0,0) red -> destination block (0..1, 0..1)
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) assert.deepEqual(img.at(x, y), RED, `red block at ${x},${y}`);
  for (const [x, y] of [[2, 0], [3, 0], [2, 1], [3, 1]]) assert.deepEqual(img.at(x, y), GREEN, `green block at ${x},${y}`);
  for (const [x, y] of [[0, 2], [1, 2], [0, 3], [1, 3]]) assert.deepEqual(img.at(x, y), BLUE, `blue block at ${x},${y}`);
  for (const [x, y] of [[2, 2], [3, 2], [2, 3], [3, 3]]) assert.deepEqual(img.at(x, y), WHITE, `white block at ${x},${y}`);
});

test('ruu_gfx_blit_rect honours the destination offset, so a canvas can be centred', { skip: !zig || !shim || !existsSync(shim) ? 'set RUU_ZIG and RUU_SHIMENV=/path/libshimenv.a' : false }, () => {
  const app = join(dir, 'centre.ruu');
  writeFileSync(app, `extern "C" fn ruu_gfx_fb_init(w: int64, h: int64) -> int64;
extern "C" fn ruu_gfx_fb_set(x: int64, y: int64, v: int64);
extern "C" fn ruu_gfx_blit_rect(x: int64, y: int64, w: int64, h: int64) -> int64;
fn main() {
  unsafe { ruu_gfx_fb_init(1, 1); }
  unsafe { ruu_gfx_fb_set(0, 0, 0xFF0000FF); }
  let r = unsafe { ruu_gfx_blit_rect(1, 2, 2, 2) };
  print("blit=" + to_string(r));
}
`);
  const out = join(dir, 'build2');
  const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const dump = join(dir, 'offset.ppm');
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, SHIM_W: '4', SHIM_H: '4', FB_DUMP: '1', SHIM_FB_DUMP_PATH: dump },
  });
  assert.equal(r.status, 0, r.stderr);
  const img = readPpm(dump);
  // 1x1 canvas drawn at (1,2) sized 2x2: the block sits there and nowhere else.
  for (const [x, y] of [[1, 2], [2, 2], [1, 3], [2, 3]]) assert.deepEqual(img.at(x, y), [255, 0, 0], `drawn at ${x},${y}`);
  for (const [x, y] of [[0, 0], [3, 3], [0, 3], [3, 0], [1, 1]]) assert.deepEqual(img.at(x, y), [0, 0, 0], `untouched at ${x},${y}`);
});

// img::scale, img::crop and img::composite: working on a picture rather than only reading and writing
// one. The assertions are the pixels, because every one of these functions can be wrong in a way that
// produces a plausible image: a scale that samples the wrong column, a crop that is off by one, a
// composite that forgets to divide by 255.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-imgedit-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A 2x2 with four distinct corners: red, green / blue, white.
const PROG = `fn main() {
  let h = img::create(2, 2);
  img::set_px(h, 0, 0, 0xFF0000FF);
  img::set_px(h, 1, 0, 0x00FF00FF);
  img::set_px(h, 0, 1, 0x0000FFFF);
  img::set_px(h, 1, 1, 0xFFFFFFFF);
  let s = img::scale(h, 4, 4);
  print("scale " + to_string(img::width(s)) + "x" + to_string(img::height(s)));
  print("row0 " + to_string(img::px(s, 0, 0)) + " " + to_string(img::px(s, 1, 0)) + " " + to_string(img::px(s, 2, 0)) + " " + to_string(img::px(s, 3, 0)));
  print("row1 " + to_string(img::px(s, 0, 1)) + " " + to_string(img::px(s, 3, 1)));
  print("corner " + to_string(img::px(s, 3, 3)));
  let c = img::crop(h, 1, 0, 1, 2);
  print("crop " + to_string(img::width(c)) + "x" + to_string(img::height(c)) + " " + to_string(img::px(c, 0, 0)) + " " + to_string(img::px(c, 0, 1)));
  print("crop past the edge " + to_string(img::crop(h, 1, 0, 2, 2)));
  let d = img::create(2, 2);
  img::set_px(d, 0, 0, 0x000000FF);
  let over = img::create(1, 1);
  img::set_px(over, 0, 0, 0xFF000080);
  print("composite " + to_string(img::composite(d, over, 0, 0)));
  print("blend " + to_string(img::px(d, 0, 0)) + " untouched " + to_string(img::px(d, 1, 1)));
  print("composite off the edge " + to_string(img::composite(d, over, 5, 5)));
  img::free(h); img::free(s); img::free(c); img::free(d); img::free(over);
}
`;

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'set RUU_ZIG to the zig binary';
let out;
function run() {
  if (out) return out;
  const file = join(dir, 'edit.ruu');
  writeFileSync(file, PROG);
  const b = join(dir, 'llvm');
  const built = spawnSync(process.execPath, [ruu, 'build', file, '--backend=llvm', `--out=${b}`], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const r = spawnSync(join(b, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  out = r.stdout.trim().split('\n');
  return out;
}

test('scale resamples by the column rule the framebuffer blit already uses', { skip, timeout: 180000 }, () => {
  const rows = run();
  assert.equal(rows[0], 'scale 4x4');
  // (c * w) / dw: columns 0 and 1 both read source column 0, columns 2 and 3 read source column 1.
  assert.equal(rows[1], 'row0 4278190335 4278190335 16711935 16711935');
  // rows follow the same rule: row 1 of 4 reads source row 0, so it is the top row of the source.
  assert.equal(rows[2], 'row1 4278190335 16711935');
  assert.equal(rows[3], 'corner 4294967295', 'the far corner is the far corner');
});

test('crop takes exactly the rectangle asked for, and refuses one that is not there', { skip, timeout: 180000 }, () => {
  const rows = run();
  assert.equal(rows[4], 'crop 1x2 16711935 4294967295', 'column 1 of the source, top to bottom');
  assert.equal(rows[5], 'crop past the edge 0', 'a rectangle that leaves the image is refused, not clamped');
});

test('composite blends source over destination and clips what falls outside', { skip, timeout: 180000 }, () => {
  const rows = run();
  assert.equal(rows[6], 'composite 1');
  // 0xFF000080 over opaque black: 255*128/255 = 128 in red, alpha 128 + 127 = 255.
  assert.equal(rows[7], 'blend 2147483903 untouched 0');
  assert.equal(rows[8], 'composite off the edge 1', 'a composite whose pixels all fall outside still ran');
});

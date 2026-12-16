// gfx::read_back and img::from_pixels: the two halves of "draw with the kit, save a PNG", split so
// neither module knows about the other. The read-back returns raw pixels and refuses a canvas with no
// surface; from_pixels turns raw pixels into an image handle. A program composes them.
//
// The refusal is the point of the read-back existing at all: px_get answers 0 for a canvas with no
// surface, so before this a geometry-only canvas read back as transparent black and a program could not
// tell that from a picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const skip = (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim';

const PROG = `import gfx;
fn main() {
  var c = gfx::new_canvas(4, 4);
  gfx::px_fill_rect(&mut c, 0, 0, 2, 2, gfx::rgb(255, 0, 0));
  match gfx::read_back(&c) {
    Ok(px) => {
      print("pixels " + to_string(px.len()));
      print("first " + to_string(px[0]) + " last " + to_string(px[15]));
      match img::from_pixels(c.w as int64, c.h as int64, &px) {
        Ok(h) => {
          match img::encode_png(h) {
            Ok(png) => {
              let d = img::decode(png);
              print("png " + to_string(img::width(d)) + "x" + to_string(img::height(d)) + " " + to_string(img::px(d, 0, 0)) + " " + to_string(img::px(d, 3, 3)));
              img::free(d);
            }
            Err(e) => { print("encode " + e.code); }
          }
          img::free(h);
        }
        Err(e) => { print("from_pixels " + e.code); }
      }
    }
    Err(e) => { print("read_back " + e.code); }
  }
  let g = gfx::surface_probe(4, 4);
  match gfx::read_back(&g) {
    Ok(px) => { print("geometry-only read back " + to_string(px.len()) + " pixels, which it must not"); }
    Err(e) => { print("refused " + e.code); }
  }
  let short: Vec<uint32> = Vec::new();
  match img::from_pixels(4, 4, &short) {
    Ok(h) => { print("short vec accepted, which it must not"); }
    Err(e) => { print("short " + e.code); }
  }
}
`;

let out;
function run() {
  if (out) return out;
  const d = mkdtempSync(join(tmpdir(), 'ruu-readback-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const src = join(d, 'rb.ruu');
  writeFileSync(src, PROG);
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  out = String(r.stdout).trim().split('\n');
  return out;
}

test('a drawn canvas reads back as pixels, becomes an image, and survives encode and decode', { skip, timeout: 180000 }, () => {
  const rows = run();
  assert.equal(rows[0], 'pixels 16', 'four by four pixels, row-major');
  assert.equal(rows[1], 'first 4278190335 last 255', 'the drawn corner is red and the untouched corner is the fill');
  assert.equal(rows[2], 'png 4x4 4278190335 255', 'the PNG carries the same two pixels');
});

test('a canvas with no surface is refused, and so is a pixel vector that is too short', { skip, timeout: 180000 }, () => {
  const rows = run();
  assert.equal(rows[3], 'refused gfx::no_surface', 'a geometry-only canvas must not read back as transparent black');
  assert.equal(rows[4], 'short img::bad_pixels', 'a Vec shorter than w*h is refused rather than read past');
});

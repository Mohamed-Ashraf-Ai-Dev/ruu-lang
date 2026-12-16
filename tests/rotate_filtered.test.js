// A filtered rotate, and a destination that cannot silently crop the corners.
//
// TWO DEFECTS WERE IN rotate_region AND BOTH ARE FIXED HERE, each with the number that shows it:
//   1. it was nearest-only, so a rotated edge carried exactly two values - a staircase. The filtered
//      path mixes the four taps in LINEAR LIGHT and the edge now carries blends.
//   2. the destination was the same side as the source, while a rotated square's bounding box is
//      larger, so the corners were quietly not drawn: the white area fell 900 -> 755 between 0 and 45
//      degrees and nothing told the caller. rotate_region_into takes the destination side and REFUSES
//      one smaller than rotate_bbox(), naming both numbers.
// The nearest path is untouched: rotate_region still draws what it drew, so the two scale tiles and
// tile 8 keep their numbers, which this file also checks by asking for the nearest block and getting
// two values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const SRC = `import gfx;
fn main() {
  var c = gfx::new_canvas(400, 200);
  gfx::clear(&mut c, gfx::rgb(13, 15, 19));
  // the source square sits away from the canvas edge: a nearest rotate reads one pixel per destination
  // pixel and a read outside the CANVAS returns black, a third value for a reason that has nothing to
  // do with rotation
  var y: int32 = 60;
  while y < 90 { var x: int32 = 60; while x < 90 { gfx::px_set(&mut c, x, y, gfx::rgb(255, 255, 255)); x += 1; } y += 1; }
  print("bbox0=" + to_string(gfx::rotate_bbox(30, 65536, 0)));
  print("bbox45=" + to_string(gfx::rotate_bbox(30, 46341, 46341)));
  // nearest into a destination the size of the source: unchanged behaviour, two values
  gfx::rotate_region(&mut c, 75, 75, 30, 46341, 46341, 200, 20);
  // filtered into a destination that holds the whole rotated square
  gfx::rotate_region_into(&mut c, 75, 75, 30, 46341, 46341, 260, 20, 43, 1);
  print("nearest " + block(&c, 200, 20, 30));
  print("filtered " + block(&c, 260, 20, 43));
  // the refusal: a destination one pixel too small must trap, and name both numbers
  gfx::rotate_region_into(&mut c, 75, 75, 30, 46341, 46341, 330, 20, 42, 1);
  print("no trap");
}
fn block(c: &gfx::Canvas, x0: int32, y0: int32, side: int32) -> string {
  var seen: Vec<uint32> = Vec::new();
  var n: int32 = 0;
  while n < side {
    var m: int32 = 0;
    while m < side {
      let p = gfx::px_get(c, x0 + m, y0 + n);
      var f = false; var i: uint64 = 0;
      while i < seen.len() { if seen[i] == p { f = true; } i += 1; }
      if !f { seen.push(p); }
      m += 1;
    }
    n += 1;
  }
  return "count=" + to_string(seen.len() as int64);
}
`;

test('rotate: filtered edge carries blends, and a too-small destination traps naming both numbers',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rotf-'));
  writeFileSync(join(d, 'rot.ruu'), SRC);
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', join(d, 'rot.ruu'), '-o', join(d, 'p'), '--backend=llvm',
    `--link=${SHIM}`, `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  const out = String(r.stdout) + String(r.stderr);

  const bbox0 = /bbox0=(\d+)/.exec(out);
  const bbox45 = /bbox45=(\d+)/.exec(out);
  assert.ok(bbox0 && bbox45, out);
  assert.equal(Number(bbox0[1]), 30, 'an unrotated 30 px square needs a 30 px destination');
  assert.equal(Number(bbox45[1]), 43, `45 degrees needs 43 px, not ${bbox45[1]}`);

  const near = /nearest count=(\d+)/.exec(out);
  const filt = /filtered count=(\d+)/.exec(out);
  assert.ok(near && filt, out);
  assert.equal(Number(near[1]), 2, `the nearest rotate produced ${near[1]} values: it must still be the two-valued path`);
  assert.ok(Number(filt[1]) > 2,
    `the filtered rotate produced ${filt[1]} values - a staircase, not a filtered edge`);

  // the refusal
  assert.notEqual(r.status, 0, 'a destination smaller than the rotated bounding box must not be drawn');
  assert.match(out, /rotate_region_into: the destination is 42 px but a 30 px square at this angle needs 43 px/,
    `the refusal must name both numbers; got: ${out.slice(-400)}`);
  assert.ok(!/no trap/.test(out), 'the program reached the line after the refusal, so it did not trap');
});

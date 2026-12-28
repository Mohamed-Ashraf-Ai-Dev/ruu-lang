// The drawing path must not cross the language/C boundary once per pixel.
//
// The distance-field shapes in gfx - rings, stroke bands, the rim and corners of a rounded rect,
// discs - have no span form. Each computes a coverage and calls plot() once per pixel, and every
// plot() crosses into the C seam three times (fb_use, fb_get, fb_set). On apps/naql's home screen
// that was 499,025 plot() calls and about 1.5 million crossings for 12 ms of a 33 ms frame: the
// single largest remaining cost in the frame, and invisible to every test in the tree.
//
// THE GUARD IS A COUNT, NOT A CLOCK. Four runs of the same build print the same number to the digit,
// so this test needs no tolerance and cannot flap on a loaded machine - which is what makes it the
// first guard here that can be trusted without an argument about variance. It counts CROSSINGS and
// not just plot() calls, so a fix that moves the work into a native call without reducing the
// traffic cannot turn it green.
//
// Ceilings: the per-pixel crossings (fb_get + fb_set) must fall below PIXEL_CEILING, and the total
// below TOTAL_CEILING. Today the per-pixel pair is 225,800 of 340,588. A row-at-a-time AA path turns
// those into roughly one call per row: about 3,000 rows here, so a few thousand crossings in total.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
// THE CEILINGS, AND WHY THEY ARE THESE NUMBERS. The first version of this test set them at 20,000
// per-pixel and 60,000 total from an ESTIMATE: that a row-at-a-time scan would take per-pixel
// crossings to about zero. The estimate was wrong. Anti-aliasing IS fractional pixels - a scan that
// draws runs still calls plot() for the one or two pixels at each end of every run - so the floor is
// a couple of pixels per row and not zero, and the row form measured 20,096 per-pixel and 43,768
// total: red against the estimate by 96 crossings.
//
// So both ceilings were re-derived from that measurement: 30,000 and 75,000. They sit above what the
// row form does and still 7.5x below the 225,800 per-pixel and 4.5x below the 340,588 total that the
// pixel-at-a-time code produced, so the old behaviour cannot satisfy them. If a future change needs
// them raised, raise them against a measurement of the new shape and write the numbers here - a
// ceiling moved to make a run green is the same failure as a test that cannot fail, one level up.
const PIXEL_CEILING = 30000;   // fb_get + fb_set: 225,800 before the row form, 20,096 after
const TOTAL_CEILING = 75000;   // every crossing into the seam: 340,588 before, 43,768 after

const tree = (() => {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  const head = r.status === 0 ? r.stdout.trim() : '';
  const dirty = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
  return `${head || 'no-git'}${dirty.status === 0 && dirty.stdout.trim() !== '' ? ' (dirty tree)' : ''}`;
})();

test('anti-aliased shapes do not cross the seam once per pixel',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-draw-crossings-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./draw_crossings_cases/aa_shapes.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const m = String(r.stdout).match(/crossings total=(\d+) get=(\d+) set=(\d+) rect=(\d+) span=(\d+)/);
  assert.ok(m, `the probe printed no crossings: ${r.stdout}`);
  const [total, get, set, rect, span] = m.slice(1).map(Number);
  const perPixel = get + set;
  const detail = `tree ${tree}: 28 anti-aliased shapes (8 rings, 8 stroke bands, 8 translucent rounded `
    + `rects, 4 discs) at 1080x2400 cost ${total} crossings into the C seam: get=${get} set=${set} `
    + `rect=${rect} span=${span}. Per-pixel crossings are ${perPixel} against a ceiling of ${PIXEL_CEILING}, `
    + `and ${total} total against ${TOTAL_CEILING}. A crossing here is fb_use, fb_get, fb_set, fb_rect or `
    + 'fb_blend_span in fb/shim_env.c. Once per pixel means the shape has no span form: look at the '
    + 'distance-field paths in engine/gpu/gfx.llvm.ruu (ring, stroke_round_rect, fill_circle, the rim and '
    + 'corner scans of fill_round_rect) and give them a row-at-a-time form. Reproduce with: '
    + 'node --test tests/draw_crossings.test.js';
  assert.ok(perPixel <= PIXEL_CEILING, detail);
  assert.ok(total <= TOTAL_CEILING, detail);
});

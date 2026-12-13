// One text path, held by a test rather than by a convention.
//
// The defect that started this was not that a bitmap font existed - it was that the bitmap font was
// the one you reached for, and the language had four other ways to reach the shaper, each with its
// own idea of the units. Consolidating them into font:: is only worth anything if the fifth way
// does not appear next month, so this test reads the tree and fails on a new direct call to the
// shaper or the measurement.
//
// What "direct" means: shapedraw::draw_ltr / draw_rtl / draw_paragraph_*, and shape::measure_* /
// wrap_* / layout_*. Inside font.ruu those are the implementation; inside shape.ruu and
// shapedraw.ruu they are the layer itself. Anywhere else is a second text path, and it has to be
// either migrated or named here with the reason it cannot be yet - a list that only shrinks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const DIRECT = /\b(shapedraw::draw_(ltr|rtl|paragraph_ltr|paragraph_rtl)|shape::(measure|wrap)_(ltr|rtl)|shape::layout_(ltr|rtl))\b/;

// The layer itself, and the one module that is the text path.
const OURS = new Set(['compiler/stdruu/font.ruu', 'compiler/stdruu/shape.ruu', 'compiler/stdruu/shapedraw.ruu']);

// Modules that still reach the layer directly, and why. Each line is a debt with a reason, not a
// permission: a new entry here should be argued for in review.
const NAMED = new Map([
  // Its whole draw API is in fixed point (x_fp, x_right_fp, base) because a fallback chain is laid
  // out glyph by glyph across faces, and the runs it draws come back in the same units. Moving it to
  // font:: means moving its callers in kitdraw/kittext too; it is the next piece.
  ['compiler/stdruu/kitfont.ruu', 'fixed-point chain layout, migrated next'],
  // Its public width is fixed point on purpose (the atlas packs runs at subpixel positions and the
  // CPU and GPU paths are compared against each other in that unit).
  ['compiler/stdruu/glyphatlas.ruu', 'fixed-point widths, compared against the GPU atlas'],
  // measure() is documented as returning 1/256 px and the cache keys on that number. Its drawing
  // already goes through font::draw_face_right.
  ['compiler/stdruu/fontdraw.ruu', 'fixed-point measure only; drawing is font::'],
  // The kit's width cache stores the line's fixed-point width rounded UP to whole pixels, and the
  // ceiling is the kit's (a row must not overflow its box by a fraction). font:: measures in whole
  // pixels, so taking its number here would round the other way and shift widget layout by a pixel.
  ['compiler/stdruu/kittext.ruu', 'width cache rounds fixed point up; a pixel-space number would round the other way'],
  // These build glyph layouts (gid, x_fp, y_fp triples) for the GPU atlas. That is the layout
  // layer's own product, not a text draw, and text_gpu:: consumes it in those units.
  ['compiler/stdruu/kittext_gpu.ruu', 'builds fixed-point layouts for the GPU atlas'],
  ['engine/gpu/android/gpu_main.ruu', 'drives the GPU atlas with fixed-point layouts; its labels draw through font::'],
]);

function ruuFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { ruuFiles(p, out); continue; }
    if (name.endsWith('.ruu')) out.push(p);
  }
  return out;
}

test('nothing draws text except font::, and the exceptions are named with a reason', () => {
  const offenders = [];
  for (const dir of ['compiler/stdruu', 'engine/gpu']) {
    for (const file of ruuFiles(join(repo, dir))) {
      const rel = file.slice(repo.length).replace(/^\/+/, '');
      if (OURS.has(rel)) continue;
      const src = readFileSync(file, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (line.trimStart().startsWith('//')) return;      // a comment about the layer is fine
        if (!DIRECT.test(line)) return;
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
  }
  const unamed = offenders.filter((o) => !NAMED.has(o.split(':')[0]));
  assert.deepEqual(unamed, [],
    `these call the text layer directly instead of font::; migrate them or name them in NAMED with a reason:\n${unamed.join('\n')}`);
  // and the named ones must still be real: a stale entry is a permission nobody is using
  for (const [file, why] of NAMED) {
    assert.ok(offenders.some((o) => o.startsWith(`${file}:`)),
      `${file} is named as still reaching the layer directly (${why}) but no longer does - remove the entry`);
  }
});

test('font:: is the only module that turns pixels into fixed point for text', () => {
  const src = readFileSync(join(repo, 'compiler/stdruu/font.ruu'), 'utf8');
  assert.match(src, /shape::measure_ltr_px/, 'font:: measures in pixels');
  assert.match(src, /shapedraw::draw_ltr_px/, 'font:: draws in pixels');
  // the conversion itself lives in shape/shapedraw, once
  const shape = readFileSync(join(repo, 'compiler/stdruu/shape.ruu'), 'utf8');
  assert.equal((shape.match(/pub fn px_to_fp/g) ?? []).length, 1, 'one conversion in shape::');
  assert.equal((shape.match(/pub const FP: int64 = 256/g) ?? []).length, 1, 'one fixed-point constant');
});

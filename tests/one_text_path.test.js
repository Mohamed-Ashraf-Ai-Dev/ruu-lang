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
// shapedraw.ruu they are the layer itself. Anywhere else is a second text path unless it is part of
// THE SUBPIXEL LAYER (below).
//
// THE SUBPIXEL LAYER. One implementation of "draw a line of text" is font::. The units are not one,
// and that is deliberate: the layout-and-atlas layer keeps fixed point (1/256 px) because the atlas
// bakes each glyph at the quarter-pixel phase it will be drawn at - text_gpu:: derives that phase
// from the fixed-point pen position - so rounding the pen before the atlas sees it would lose the
// phase and put glyphs up to half a pixel off, with the CPU and GPU renders no longer the same
// picture. Two units with a stated boundary beat one unit with a quality loss nobody here can test
// on a device.
//
// A change that moves a module out of this layer has to show tests/widget_pixels.test.js (the kit's
// frame, pinned by checksum) and tests/glyphatlas_gate.test.js (the atlas) green BEFORE it starts,
// and green after. Those two are the only things that can see a half-pixel regression, and they
// only work if they were green first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const DIRECT = /\b(shapedraw::draw_(ltr|rtl|paragraph_ltr|paragraph_rtl)|shape::(measure|wrap)_(ltr|rtl)|shape::layout_(ltr|rtl))\b/;

// The layer itself, and the one module that is the text path.
const OURS = new Set(['compiler/stdruu/font.ruu', 'compiler/stdruu/shape.ruu', 'compiler/stdruu/shapedraw.ruu']);

// The subpixel layer: modules that work in fixed point on purpose, each with the reason. These are
// boundaries, not debts - but a new entry still has to be argued for in review, and the gate above
// applies to any change that touches one.
const NAMED = new Map([
  // These build glyph layouts (gid, x_fp, y_fp triples) for the GPU atlas. A layout is the layer's
  // own product, not a text draw: text_gpu:: packs it into an atlas, and the CPU and GPU paths are
  // compared against each other in those units. Every draw and every measurement in the language
  // goes through font::; this is the one thing that is not a draw.
  // A LAYOUT width rounds up by rule (a box must never be narrower than its text) and the ceiling
  // needs the shaper's fixed point to exist at all. Its drawing goes through font::.
  ['compiler/stdruu/kittext.ruu', 'layout widths round up by rule; the ceiling needs the fixed-point width'],
  // The atlas: it bakes each glyph at the quarter-pixel phase the pen position implies, which is
  // the whole reason the layer keeps fixed point.
  ['compiler/stdruu/glyphatlas.ruu', 'bakes glyphs at their subpixel phase, so it packs fixed-point layouts'],
  ['compiler/stdruu/kittext_gpu.ruu', 'builds fixed-point layouts to feed the atlas'],
  ['engine/gpu/android/gpu_main.ruu', 'drives the atlas with fixed-point layouts; its labels draw through font::'],
]);

function ruuFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { ruuFiles(p, out); continue; }
    if (name.endsWith('.ruu')) out.push(p);
  }
  return out;
}

test('nothing draws text except font::, and the subpixel layer is named with its reason', () => {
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
    `these call the text layer directly instead of font::; migrate them, or name them in NAMED as part of the subpixel layer with the reason:\n${unamed.join('\n')}`);
  // and the named ones must still be real: a stale entry is a permission nobody is using
  for (const [file, why] of NAMED) {
    assert.ok(offenders.some((o) => o.startsWith(`${file}:`)),
      `${file} is named in the subpixel layer (${why}) but no longer reaches it - remove the entry`);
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

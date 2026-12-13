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
  // These build glyph layouts (gid, x_fp, y_fp triples) for the GPU atlas. A layout is the layer's
  // own product, not a text draw: text_gpu:: packs it into an atlas, and the CPU and GPU paths are
  // compared against each other in those units. Every draw and every measurement in the language
  // goes through font::; this is the one thing that is not a draw.
  // rounds up by rule, see its measure() and the "Widths" note: a layout width must never be
  // smaller than its text, and the shaper's fixed point is the only place the ceiling can come from
  ['compiler/stdruu/kittext.ruu', 'layout widths round up by rule; the ceiling needs the fixed-point width'],
  ['compiler/stdruu/glyphatlas.ruu', 'builds the atlas, so it packs fixed-point layouts'],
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

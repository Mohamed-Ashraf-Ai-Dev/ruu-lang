import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { functions } from './_gfx_copies_parser.js';

// The rasterizer exists once per pixel seam: the pixel buffer, the wasm framebuffer, the GLES
// framebuffer an APK builds against, and the web canvas. They are meant to be the same drawing
// code behind four seams, and they were not: a line was anti-aliased in none of them, and while
// fixing that it turned out the four had already drifted apart in functions that are not seams at
// all. A test per copy cannot catch that, because three copies pass while the fourth is the one
// the phone runs. This test compares the copies to each other.
//
// WHY THERE ARE FOUR COPIES, in one sentence, for whoever is about to add a fifth: the drawing code
// writes into four different surfaces - a Ruu pixel buffer, the wasm framebuffer, the GLES surface an
// APK draws into, and the HTML canvas - so the SEAM has to be written four times, but the drawing
// code does not. The duplication of the drawing code is NOT the price of the four surfaces; it is the
// price of not having generated the other three from the first yet. Do not assume it is structural.
// Three lists, and every function in every copy has to be in one of them, so a new function in a
// new copy has to be classified by a person instead of drifting in unnoticed.
//
// WHY THERE ARE FOUR COPIES, in one sentence, for whoever is about to add a fifth: the drawing code
// writes into four different surfaces, so four SEAMS are real - but the four copies of everything
// else are not the price of four surfaces, they are the price of not having generated the other
// three from the first yet.
//
// AND THIS TEST CANNOT SEE ALL OF THEM, which it should say out loud. It discovers Ruu files with a
// `pub struct Canvas`, so it sees four copies of the DRAWING CODE. The blend itself exists FIVE
// times: the fifth is compiler/backend/fbrow/blend_row.h, a C header every img::blit goes through,
// which stayed on the sRGB lerp while the four below moved to light - so a sprite blitted through
// img:: stopped matching the same sprite drawn through gfx, and an android job noticed before
// anyone here did. A guard whose subject is "the copies I can parse" has a blind spot, and the
// fifth copy lived in it.
//
// TWO CHECKS COVER IT, and they are different lines rather than duplicates: tests/blend_row_vs_ruu
// drives blit_check.ruu through the host seam and compares the C row blend against the Ruu
// reference end to end; tests/fbrow_blend.test.js compiles the header with cc and sweeps every
// alpha from 0 to 255 against gfx::blend, 512 comparisons in about a second. Run both whenever
// this file is in your hands.
//
// THIS TEST IS THE SECOND LINE OF DEFENCE, NOT THE FIRST. The first line is, for every user-visible
// output, one check that goes through the shipping path end to end and compares the result against
// a reference. This guard compares implementations against each other, which is why it could not
// see a fifth copy written in another language - and did not, on 12 Dec.

// The pixel seam: this is the whole point of having four copies, so they are expected to differ.
const SEAM = new Set([
  'new_canvas', 'px_get', 'px_set', 'px_fill_rect', 'plot', 'checksum', 'ppm',
  'blend_span', 'surface_probe',
]);

// Deliberate per-file differences: an optimised path or an older widget layer. Each one is a
// decision someone made, so each one is named with the file it belongs to rather than skipped.
//
// WHAT THE EXCEPTIONS MEAN, in plain words, because the list can read as bookkeeping: the app's
// rounded rectangles are a DIFFERENT IMPLEMENTATION from the one every test exercises. engine/gpu
// carries its own fill_rect, round_rect_dist, fill_round_rect and stroke_round_rect plus six
// fast-path helpers, and it is the copy an APK builds against (every examples/*/ruu.json declares
// "modules": ["../../engine/gpu"]). So "the copies are identical" is true only of the functions
// this test covers, not of the drawing code as a whole.
//
// How the list becomes empty: one copy is the source and the other three are GENERATED from it,
// with only the pixel seam written by hand. That is the real answer, and it is a change with its
// own performance question (it deletes engine/gpu's fast paths), so it is not done here.
const PER_FILE = {
  'engine/gpu/gfx.ruu': new Set([
    'fill_rect', 'round_rect_dist', 'fill_round_rect', 'stroke_round_rect',
    'charset', 'font', 'blur_region', 'shadow_round_rect',
    // WHICH SHADOW WRITER A FRAME USES, and it exists only here. The kit bench measures the mask
    // composite and the plot() loop in one process, on the same machine, in the same run, so the
    // switch has to be a property of this module rather than of a build - no other copy has a shadow
    // implementation at all, and a copy that grew one would need its own switch named here.
    // The plot() writer kept as the reference the shim's composite is checked against, and the
    // bench's "old" side: same pixels, one call per pixel.
    'shadow_round_rect_plot',
    // The mask the composite reads: shadow_ensure allocates it in the shim and uploads it once per
    // rebuild, and shadow_plot is the writer it is checked against. Neither exists in the other
    // copies, which have no shadow implementation at all.
    'shadow_ensure', 'shadow_plot',
    'shadow_set_native', 'shadow_native',
    'rr_scan', 'inside_round_rect', 'fill_round_rect_buf', 'blur_buf', 'shadow_build',
    // the shadow build, after it stopped allocating per rebuild: the same deliberate difference as
    // blur_buf and shadow_build above - engine/gpu keeps its own shadow implementation, and this is
    // that implementation's own set of functions (refill in place, and the silhouette fill, the
    // blur pass and the tap-table fill it is split into).
    'shadow_zero', 'shadow_kernel_put', 'fill_shadow_sil', 'blur_shadow',
    // The half-resolution pass. It is engine/gpu's own shadow implementation again - the other
    // copies have no shadow blur at all, and none of them has a half-size scratch buffer - so it is
    // a deliberate difference named here rather than shared code that drifted.
    'blur_shadow_half',
    // A deliberate difference, and named for the same reason as the rest: present_rect and
    // present_rect_nearest wrap the C seam ruu_gfx_blit_rect_filtered, which exists only on the two
    // native targets. The other three copies have no such entry point, so the same body there
    // would be a call to a symbol their target does not provide.
    'present_rect', 'present_rect_nearest',
  ]),
  'examples/demo/kitweb/gfx.canvas.ruu': new Set(['blur_region', 'shadow_round_rect']),
  'examples/gfx/gfx_fb.ruu': new Set(['draw_ui']),
};

// Functions a copy does not have at all. The fb copy predates the blur.
const ABSENT = {
  'examples/gfx/gfx_fb.ruu': new Set(['blur_clamp_fp', 'blur_wt', 'blur_region', 'shadow_round_rect',
    'present_rect', 'present_rect_nearest']),
  // present_rect and present_rect_nearest are wrappers over a C seam call,
  // ruu_gfx_blit_rect_filtered, which only the two native targets provide (fb/shim_env.c for the
  // host framebuffer and compiler/backend/llvm.js for the GLES surface). These two copies declare
  // no ruu_gfx_* externs at all, so they cannot call it: the function is absent here because the
  // seam behind it is, not because the drawing code differs. If a filtered present is added to the
  // wasm or canvas target, these entries come off in the same change.
  'examples/gfx/gfx.ruu': new Set(['present_rect', 'present_rect_nearest']),
  'examples/demo/kitweb/gfx.canvas.ruu': new Set(['present_rect', 'present_rect_nearest']),
};

const ROOT = process.cwd();

function canvasFiles(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules' || name === '.zig-cache') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { canvasFiles(p, out); continue; }
    if (!name.endsWith('.ruu')) continue;
    if (readFileSync(p, 'utf8').includes('pub struct Canvas')) out.push(relative(ROOT, p));
  }
  return out.sort();
}

const FILES = canvasFiles();
const REF = 'examples/gfx/gfx.ruu';

test('the rasterizer has exactly four copies, and a fifth one has to be a decision', () => {
  assert.deepEqual(FILES, [
    'engine/gpu/gfx.ruu',
    'examples/demo/kitweb/gfx.canvas.ruu',
    'examples/gfx/gfx.ruu',
    'examples/gfx/gfx_fb.ruu',
  ]);
});

test('every function in every copy is classified as a seam, a named exception, or shared', () => {
  const ref = functions(REF);
  for (const f of FILES) {
    const per = PER_FILE[f] ?? new Set();
    const mine = functions(f);
    for (const [name, body] of mine) {
      // the same code as the reference needs no classification: that is what "shared" means
      const known = SEAM.has(name) || per.has(name) || ref.get(name) === body;
      assert.ok(known,
        `${f}: '${name}' is not a seam and not a named exception in tests/gfx_copies.test.js. ` +
        'Either it is the same drawing code in every copy, in which case remove it from here and ' +
        'make the bodies match, or it is a deliberate difference, in which case name it.');
    }
  }
});

test('the drawing code that is shared really is identical in every copy that has it', () => {
  const ref = functions(REF);
  const mismatched = [];
  for (const f of FILES) {
    if (f === REF) continue;
    const per = PER_FILE[f] ?? new Set();
    const absent = ABSENT[f] ?? new Set();
    const mine = functions(f);
    for (const [name, body] of mine) {
      if (SEAM.has(name) || per.has(name)) continue;
      if (!ref.has(name)) continue;
      if (ref.get(name) !== body) mismatched.push(`${f}: ${name}`);
    }
    // and nothing a copy is supposed to have may go missing
    for (const name of ref.keys()) {
      if (SEAM.has(name) || per.has(name) || absent.has(name)) continue;
      if (!mine.has(name)) mismatched.push(`${f}: ${name} is missing`);
    }
  }
  assert.deepEqual(mismatched, [],
    'the copies have drifted: ' + mismatched.join(', '));
});

test('a line and a stroke are the same code in all four copies', () => {
  // The functions this test was written for, named so the failure reads as the defect and not as
  // a list: a line fixed in one copy and not the others is exactly what happened.
  for (const f of FILES) {
    const fs = functions(f);
    for (const name of ['line', 'stroke_line', 'seg', 'seg_dist', 'unit', 'cover_of']) {
      assert.ok(fs.has(name), `${f} has no ${name}()`);
    }
    assert.match(fs.get('line'), /seg\(c, x0, y0, x1, y1, 1, color\)/, `${f}: line() must be the 1px stroke`);
    assert.match(fs.get('stroke_line'), /seg\(c, x0, y0, x1, y1, t, color\)/, `${f}: stroke_line() must be the stroke at t`);
    assert.ok(!/Bresenham/.test(fs.get('line')), `${f}: line() is back to Bresenham`);
  }
});

// font: the ordinary text call draws a real face, and the numbers say so.
//
// The program (tests/kit/font_api.ruu) draws the same string through font::draw and through
// gfx::draw_text and prints measurements of both. Every assertion here is one of those
// measurements, so pointing font:: back at the bitmap font turns this test red rather than leaving
// it green for the wrong reason:
//
//   proportional widths   measure("ii") < measure("WW"), and the bitmap's text_width is equal for
//                         both (that is what monospaced means). Equal measures on the font path is
//                         exactly the regression.
//   antialiasing          the font render has pixels that are neither background nor ink, the
//                         bitmap render has none.
//   difference            the two renders' checksums differ at the same box.
//   pixel wrapping        more than one line for a long string, and no line wider than the budget.
//   weight                with two faces loaded BOLD differs from REGULAR; with one it does not,
//                         and has_bold says which case it is.
//   the fallback          with no face, measure() is the bitmap's text_width and loaded() is false.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('font:: draws a real face: proportional, antialiased, wrapped in pixels', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-font-'));
  mkdirSync(join(d, 'out'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/font_api.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, `--module-root=${fonts}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { cwd: d, env: { ...process.env, GFX_DIR: d, SHIM_W: '360', SHIM_H: '170' } });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  const num = (tag) => {
    const m = out.match(new RegExp(`^${tag} (-?\\d+)$`, 'm'));
    assert.ok(m, `${tag} missing from the program's output:\n${out}`);
    return Number(m[1]);
  };

  assert.match(out, /^loaded true$/m, out);
  assert.match(out, /^has_bold_one false$/m, out);
  assert.match(out, /^has_bold_two true$/m, out);

  // proportional: the whole point of a real face
  assert.ok(num('measure_ii') < num('measure_WW'),
    `font::measure("ii") must be narrower than measure("WW"): ${num('measure_ii')} vs ${num('measure_WW')}`);
  assert.equal(num('bitmap_ii'), num('bitmap_WW'), 'the bitmap control must be monospaced, or it is not a control');

  // measured, not guessed: the face's own line height at this size
  assert.ok(num('line_h') > 0 && num('ascent') > 0, out);
  assert.ok(num('ascent') < num('line_h'), 'ascent is inside the line height');

  // antialiasing: grey pixels on the font path, none on the bitmap path
  assert.ok(num('grey_font') > 0, 'the font path left no antialiased pixels');
  assert.equal(num('grey_bitmap'), 0, 'the bitmap path is not antialiased; if it is, the control is wrong');
  assert.match(out, /^differs true$/m, 'font::draw and gfx::draw_text drew the same pixels');

  // wrapping with a pixel budget
  assert.ok(num('wrap_lines') > 1, `a ${num('wrap_budget')}px budget must split that sentence`);
  assert.ok(num('wrap_widest') <= num('wrap_budget'),
    `a wrapped line is ${num('wrap_widest')}px wide, over the ${num('wrap_budget')}px budget`);

  // a weight is a face, and the module says when it has one
  assert.match(out, /^weight_differs true$/m, 'BOLD must draw a different face when two are loaded');
  assert.match(out, /^weight_same_without_bold true$/m, 'with one face, BOLD falls back to it');

  // the fallback is the bitmap font, named
  assert.match(out, /^empty_loaded false$/m, out);
  assert.equal(num('empty_measure'), num('empty_bitmap_measure'), 'with no face, measure() must be text_width');

  // and the render it wrote is a picture somebody can look at
  assert.ok(existsSync(join(d, 'out', 'font_api.ppm')), 'the program wrote no PPM');
});

// gfxtext: the fallback is the bitmap path pixel for pixel, and the shaped path is draw_rtl itself.
//
// The program draws the same text twice on two canvases and compares checksums, so both directions
// are measurements of the pixels: with no face loaded, text() must equal gfx::draw_text exactly;
// with a face loaded, the RTL line must equal shapedraw::draw_rtl at the same box, anchor and pixels
// per em, and must differ from the bitmap line, or nothing was shaped and the comparison would pass
// for the wrong reason. It needs the llvm backend and the host shim, so it skips where those are
// absent; tests/font_copies.test.js keeps the face it reads from drifting.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('gfxtext: no face is the bitmap path, a loaded face is the shaper', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-gfxtext-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/gfxtext_dispatch.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, `--module-root=${fonts}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d, SHIM_W: '360', SHIM_H: '160' } });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  assert.match(out, /loaded_before false/, out);        // nothing is loaded until load() says so
  assert.match(out, /bitmap_equal true/, out);          // the fallback is gfx::draw_text, pixel for pixel
  assert.match(out, /loaded true/, out);
  assert.match(out, /shaped_equal true/, out);          // the shaped line is shapedraw::draw_rtl itself
  assert.match(out, /shaped_differs_from_bitmap true/, out);   // and it really shaped
  assert.match(out, /ltr_shaped true/, out);            // a loaded face shapes LTR too
  assert.match(out, /ltr_matches_draw true/, out);      // and it is the same draw font:: does at that box
});

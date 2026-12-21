// The two width numbers, at the boundary where they differ.
//
// A LAYOUT width rounds up (kittext::measure) so a box is never narrower than its text; a DRAWING
// measurement rounds to nearest (font::measure) so it agrees with the ink. This test finds a string
// and size whose shaped width is exactly N + 0.5 px and holds both functions to the rule there. If
// the search finds no such pair the test fails rather than passing on an input that never reaches the
// boundary - a rounding rule tested off the boundary proves nothing.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('layout widths round up, drawing measurements round to nearest', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-width-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/width_rounding.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  // No --link: the program reaches font:: through the PixelSink seam, which removed the transitive
  // extern "C" declaration this flag used to have something to link. The compiler refuses a --link
  // with nothing to link, and it is right to.
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm',
    `--module-root=${gpu}`, `--module-root=${fonts}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d } }).stdout);
  const num = (tag) => {
    const m = out.match(new RegExp(`^${tag} (-?\\d+)$`, 'm'));
    assert.ok(m, `${tag} missing:\n${out}`);
    return Number(m[1]);
  };
  assert.match(out, /^found true$/m, `no half-pixel width was found, so the boundary was not tested:\n${out}`);
  const fp = num('fp');
  assert.equal(fp % 256, 128, `the case must sit exactly on the half pixel, got ${fp}/256 px`);
  const draw = num('draw_px');
  const layout = num('layout_px');
  assert.equal(draw, Math.floor(fp / 256), `the drawing measurement must round to nearest: ${draw} vs ${fp}/256`);
  assert.equal(layout, draw + 1, `the layout width must round up: layout ${layout}, draw ${draw}, fp ${fp}/256`);
});

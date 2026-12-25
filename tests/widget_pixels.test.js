// Widgets, drawn to pixels, pinned.
//
// This fixture exists because a change to the kit's text path is the kind of change a green suite
// cannot judge: it moves calls that decide where a glyph lands, and the tests around it assert
// layout numbers, not pixels. So the frame is pinned by checksum. It was used the same way to judge
// moving kitfont onto font::: the tree before the change and the tree after it produced this exact
// checksum and byte-identical PPMs, so that commit's diff in pixels was zero.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('the kit renders the same widgets to the same pixels', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-widgets-'));
  mkdirSync(join(d, 'out'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/widgets_pixels/main.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program'), [], { cwd: d, env: { ...process.env, GFX_DIR: d } }).stdout);
  assert.match(out, /ok=true/, out);
  assert.match(out, /runs=6/, out);
  // the frame, pinned: a widget that moves by a pixel changes this number.
  //
  // 2330070024 -> 3360059622, and the number moved WITH its split rather than instead of one. Built at
  // each tree on the same host with the same shim:
  //   406dd63d (main)      2330070024
  //   1b319093             602905573   text: a pen position resolves in 1/16 px
  //   51329f0e             3360059622  text: the fill's two axes split, so the subpixel fix stops
  //                                     paying for vertical supersampling
  //   49f24256, b9a53196   3360059622  unchanged after those two
  //   b09a236d + coverage  3943426618  coverage composites in the encoded values a browser
  //                                     composites, not in linear light (see the coverage row and
  //                                     tests/fixtures/browser_compositing_capture.json): every
  //                                     partially covered edge pixel moves, geometry does not
  // Between main's frame and this one, 2,218 of the 108,000 pixels (360x300) differ, and every one of
  // the 2,218 is an edge pixel - each has a 4-neighbour of a different value in main's own frame, and
  // none sits inside a uniform region. Ink gained 2,069 against 2,226 lost, so this is a coverage
  // shift along glyph edges and not a gain or a loss of ink. The two commits above are the members,
  // and the gates beside this one in the same run (srgb_decode_sites, aa_coverage, scale_filter,
  // glyphatlas_gate) are all still green.
  assert.match(out, /checksum=3943426618\b/, `the rendered frame changed:\n${out}`);
  assert.ok(existsSync(join(d, 'out', 'widgets_pixels.ppm')), 'the fixture wrote no PPM');
});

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
  // the frame, pinned: a widget that moves by a pixel changes this number
  assert.match(out, /checksum=2330070024\b/, `the rendered frame changed:\n${out}`);
  assert.ok(existsSync(join(d, 'out', 'widgets_pixels.ppm')), 'the fixture wrote no PPM');
});

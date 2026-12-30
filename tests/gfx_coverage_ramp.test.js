// gfx_coverage_ramp: a partially covered pixel is composited in the ENCODED 8-bit values the surface
// stores, which is what a browser does, and not in linear light.
//
// This is the measurement behind the Arabic twin row. The same shaped line through gfx::Canvas on
// llvm and through canvas::BufferSink in a wasm page had identical geometry and different ink: the
// web picture had 1,004 dark pixels against the native 646. A 256-step coverage ramp through each
// sink named the wrong one without any argument about what the text should look like - the browser
// sink gave 128 at 50% coverage and gfx gave 187, and the two ramps differed at 254 of 256 steps by
// a mean of 48 levels. 128 is halfway between black and white; 187 is what mixing in linear light
// returns for the same coverage, and it is why every antialiased edge on the native surface was
// lighter than the same edge in a browser.
//
// WHAT THE CHANGE LOOKS LIKE, for the next person who asks "did this move the picture". Measured on
// examples/kit-demo/kitdemo.ruu at 1080x2400, rendered from the tree before the fix and from the
// tree after it, both at ratio 1: 284,076 of 2,592,000 pixels changed - 11.0% - with a worst channel
// difference of 55, at (71,143). Most of them moved by less than a visible step, and the ones that
// moved most are the soft edges: a card's shadow band and the antialiased edge of a glyph. On a text
// line the change is total and visible (the same three-line Arabic frame is 0 of 37,400 pixels away
// from the browser's picture after the fix and 1,507 away before it); on a screen full of cards it
// reads as slightly heavier edges, which is the honest way to describe it.
//
// It needs the llvm backend and the host shim, so it skips where those are absent, like the other
// gfx text tests.
// RATIO-INDEPENDENT: the ramp renders one pixel per coverage value at ratio 1 and asserts the 256
// values the surface produces; the rule under test is what the blend does with an 8-bit coverage
// value, which a device pixel ratio does not change. Its browser twin, tests/gfx_wasm_ramp.test.js,
// carries the same declaration and pins the same values through the wasm surface.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('gfx: a coverage ramp composites in sRGB, not in linear light', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ramp-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/coverage_ramp.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, '--cap=env'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stderr));
  const rows = String(r.stdout).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  assert.equal(rows.length, 256, 'one row per coverage step');
  for (const [k, cr, cg, cb] of rows) {
    // black at coverage k over white, per channel, in the encoded values: the same arithmetic
    // canvas::BufferSink's over() does, and the same answer a browser gives.
    const want = Math.floor((0 * k + 255 * (255 - k) + 127) / 255);
    assert.deepEqual([cr, cg, cb], [want, want, want], `coverage ${k} of 255`);
  }
  // The two numbers the row is about, named so a reader who breaks this sees which way it broke.
  assert.equal(rows[128][1], 127, '50% coverage is halfway between black and white');
  assert.notEqual(rows[128][1], 187, '187 is linear-light compositing: the defect this row pins');
});

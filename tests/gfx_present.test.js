import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The present is a scaled blit of the whole canvas, and its filter is the difference between a
// picture and a grid of blocks: at k=3 every 1px anti-aliased ramp becomes a 3x3 square. This
// guards the two halves of the fix - that the runtime can be asked for a filter at all, and that
// the apps that present a logical-size canvas ask for the filtered one.
const ROOT = process.cwd();
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('the runtime takes the filter as an argument instead of hardcoding NEAREST', () => {
  const rt = read('compiler/backend/llvm.js');
  assert.match(rt, /int64_t ruu_gfx_blit_rect_filtered\(int64_t x, int64_t y, int64_t dw, int64_t dh, int64_t linear\)/,
    'the filtered present exists in the runtime');
  assert.match(rt, /const unsigned int filter = linear \? \(unsigned int\)RUU_GL_LINEAR : \(unsigned int\)RUU_GL_NEAREST;/,
    'the filter is chosen from the argument, not fixed');
  // the nearest path must still be reachable, because it is what the old call did
  assert.match(rt, /int64_t ruu_gfx_blit_rect\(int64_t x, int64_t y, int64_t dw, int64_t dh\) \{\s*return ruu_gfx_blit_rect_impl\(x, y, dw, dh, 0\);/,
    'ruu_gfx_blit_rect still means nearest');
});

test('the GLES seam exposes both present paths by name', () => {
  const g = read('engine/gpu/gfx.llvm.ruu');
  assert.match(g, /pub fn present_rect\(/, 'present_rect exists');
  assert.match(g, /pub fn present_rect_nearest\(/, 'present_rect_nearest exists');
  assert.match(g, /present_rect[\s\S]{0,200}ruu_gfx_blit_rect_filtered\(x, y, w, h, 1\)/,
    'present_rect asks for the filtered path');
  assert.match(g, /present_rect_nearest[\s\S]{0,200}ruu_gfx_blit_rect_filtered\(x, y, w, h, 0\)/,
    'present_rect_nearest asks for nearest');
});

test('an app that presents a logical-size canvas presents it filtered', () => {
  const apps = [
    'examples/apkraf/main.ruu',
    'examples/kit-demo-ar/kitdemo.ruu',
    'examples/kit-demo/kitdemo.ruu',
  ];
  for (const app of apps) {
    const s = read(app);
    assert.match(s, /gfx::present_rect\(/, `${app} presents through the filtered path`);
    assert.ok(!/ruu_gfx_blit_rect\(/.test(s.replace(/extern "C" fn ruu_gfx_blit_rect[^\n]*\n/, '')),
      `${app} has no bare ruu_gfx_blit_rect call left, which would present unfiltered`);
  }
});

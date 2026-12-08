// img::from_rgba: a program's own RGBA8 pixels, drawn by the same img::blit a decoded PNG takes.
//
// The picture is 4x4 with four rows of four known pixels, one half-alpha and one fully transparent,
// so this measures the four things that can be wrong and are invisible in a diff: the byte order
// (RGBA in memory, not ARGB), the row order (top-down, so row 1 lands under row 0), the stride (no
// padding, so a 4x4 is exactly 64 bytes), and what alpha does (opaque replaces, half blends by the
// row blend's own arithmetic, zero leaves the destination alone).
//
// The program prints the numbers and the expected values are computed here from the same table, so
// a wrong pixel is reported as a wrong pixel rather than as a count of passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostShim } from './_shim.js';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const root = new URL('..', import.meta.url).pathname;

// The picture the program carries, as 0xRRGGBBAA words: row 0 red, green, blue, white; row 1 a
// half-alpha brown, a fully transparent pixel, then two opaque; rows 2 and 3 all distinct.
const PICTURE = [
  0xff0000ff, 0x00ff00ff, 0x0000ffff, 0xffffffff,
  0x80402080, 0x00000000, 0x102030ff, 0x405060ff,
  0x112233ff, 0x445566ff, 0x778899ff, 0xaabbccff,
  0x010203ff, 0x040506ff, 0x070809ff, 0x0a0b0cff,
];
const BG = ((24 << 24) | (28 << 16) | (40 << 8) | 0xff) >>> 0;

// The row blend in compiler/backend/fbrow/blend_row.h, written out here so the expectation does not
// come from the code under test: straight alpha, rounded, result opaque.
function blend(dst, src) {
  const a = src & 0xff;
  const ch = (shift) => {
    const s = (src >>> shift) & 0xff, d = (dst >>> shift) & 0xff;
    return Math.floor((s * a + d * (255 - a) + 127) / 255) & 0xff;
  };
  return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | 0xff) >>> 0;
}

const line = (out, name) => {
  const m = new RegExp(`^${name} (-?\\d+)$`, 'm').exec(out);
  assert.ok(m, `the program printed no "${name}" line:\n${out}`);
  return Number(m[1]);
};

test('img::from_rgba draws raw RGBA8 bytes through img::blit', { timeout: 300000, skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-fromrgba-'));
  const ruu = join(root, 'bin', 'ruu.js');
  const src = new URL('./img_from_rgba/main.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${join(root, 'engine/gpu')}`, `--module-root=${join(root, 'compiler/stdruu')}`], { encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, `build failed:\n${b.stdout}${b.stderr}`);
  const run = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8', cwd: d, env: { ...process.env, SHIM_W: '32', SHIM_H: '32' } });
  const out = String(run.stdout) + String(run.stderr);
  assert.equal(run.status, 0, `the program failed (${run.status}):\n${out}`);
  assert.doesNotMatch(out, /^FAIL /m, `a check failed:\n${out}`);
  assert.match(out, /pass=\d+ fail=0$/m, `every check must pass:\n${out}`);

  // Every source pixel, read back through img::px: the byte order and the row order.
  for (let i = 0; i < 16; i++) {
    const m = new RegExp(`^px ${i} (\\d+)$`, 'm').exec(out);
    assert.ok(m, `no px line for pixel ${i}:\n${out}`);
    assert.equal(Number(m[1]), PICTURE[i], `pixel ${i} (column ${i % 4}, row ${Math.floor(i / 4)}) is not the byte that went in`);
  }

  // The scaled draw on the canvas: the corners, a 2x block, the blend and the transparent pixel.
  assert.equal(line(out, 'bg'), BG, 'the canvas background is not what clear() set');
  assert.equal(line(out, 'outside'), BG, 'a pixel outside the blit rect must be untouched');
  assert.equal(line(out, 'tl'), 0xff0000ff, 'the top-left of the source must land at the top-left of the rect');
  assert.equal(line(out, 'tl_2x2'), 0xff0000ff, 'a 2x scaled block must be solid');
  assert.equal(line(out, 'tr'), 0xffffffff, 'the top-right of the source must land at the right of the first row');
  assert.equal(line(out, 'half'), blend(BG, 0x80402080), 'a half-alpha pixel must blend over what was there');
  assert.equal(line(out, 'transparent'), BG, 'a transparent pixel must leave the destination alone');
});

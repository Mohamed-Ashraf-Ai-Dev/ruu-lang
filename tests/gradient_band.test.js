import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// A GRADIENT BANDS WHEN THE RAMP IS SHORT, AND THE DITHER IS WORTH IT ONLY THERE.
//
// Measured on a 600 px ramp, longest run of one value (a run of tens of pixels is a visible band):
//
//   levels   encoded lerp   + dither (horizontal)   + dither (vertical)
//     12          52                16                     16
//     32          19                16                     16
//     64          10                 9                      9
//    128           5                 5 (dither off)         5
//
// Both ramps are 600 px: the horizontal one is 600 px wide and the vertical one 600 px tall. (The
// first run of this measurement compared a 600 px horizontal ramp against a 300 px vertical one and
// read 9 against 8 at 64 levels and 5 against 3 at 128; that was the ramp length, not the axis.)
//
// So the primitive dithers up to a 64-level span and interpolates plainly above it, and the threshold
// is indexed by the step along the gradient, which is why the vertical ramp reads the same as the
// horizontal one at 12 and 32 levels. tests/gradient_band/main.ruu draws all three cases and prints
// the numbers; this asserts them, including the rotation stability that a threshold indexed by x or y
// would fail.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-grad-band-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the gradient-band comparison has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the gradient-band comparison cannot run, and a check that cannot run must not report as passed');
});

test('the dither shortens the bands on short ramps, is stable across a 90-degree rotation, and is off on long ones', () => {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, 'gb');
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/gradient_band/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', '--module-root=engine/gpu', `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const rows = {};
  for (const line of r.stdout.split('\n')) {
    const m = /^levels=(\d+) plain_h=(\d+) dither_h=(\d+) dither_v=(\d+)$/.exec(line.trim());
    if (m) rows[Number(m[1])] = { plain: Number(m[2]), h: Number(m[3]), v: Number(m[4]) };
  }
  assert.deepEqual(Object.keys(rows).map(Number).sort((a, b2) => a - b2), [12, 32, 64, 128], r.stdout);

  // 12 levels: the encoded lerp bands badly, the dither breaks it, and both axes agree.
  assert.ok(rows[12].plain >= 40, `a 12-level ramp over 600 px bands (plain=${rows[12].plain})`);
  assert.ok(rows[12].h <= rows[12].plain / 2, `the dither at least halves the longest band (plain=${rows[12].plain}, dither=${rows[12].h})`);
  for (const lv of [12, 32, 64, 128]) {
    assert.equal(rows[lv].h, rows[lv].v, `the same ${lv}-level ramp rotated 90 degrees reads the same (h=${rows[lv].h}, v=${rows[lv].v}): the threshold comes from the step along the gradient, not from x or y, and both ramps are 600 px`);
  }

  // THE BOUNDARY OF THE RULE: 64 levels dithers, 65 does not, so two gradients meeting with those
  // spans have different texture either side. The boundary value must not jump, and the two textures
  // must be close enough in mean step that the seam is not a line.
  const seams = {};
  for (const line of r.stdout.split('\n')) {
    const m = /^seam (\d) (\d+)->(\d+) delta (-?\d+) mean_l (\d+) mean_r (\d+)$/.exec(line.trim());
    if (m) seams[Number(m[1])] = { l: Number(m[2]), rr: Number(m[3]), delta: Number(m[4]), ml: Number(m[5]), mr: Number(m[6]) };
  }
  assert.deepEqual(Object.keys(seams).map(Number).sort(), [0, 1], r.stdout);
  for (const k of [0, 1]) {
    assert.equal(seams[k].delta, 0, `seam row ${k}: the boundary value must be continuous (${seams[k].l}->${seams[k].rr})`);
    assert.ok(Math.abs(seams[k].ml - seams[k].mr) <= 5, `seam row ${k}: the textures either side must be within 0.05 of a level (mean step x100 ${seams[k].ml} vs ${seams[k].mr})`);
  }

  // 128 levels: the dither is off, so the primitive is exactly the plain lerp.
  assert.equal(rows[128].h, rows[128].plain, `above a 64-level span the primitive must not dither (plain=${rows[128].plain}, primitive=${rows[128].h})`);
  assert.ok(rows[128].plain <= 8, `a 128-level ramp is already smooth (plain=${rows[128].plain})`);
});

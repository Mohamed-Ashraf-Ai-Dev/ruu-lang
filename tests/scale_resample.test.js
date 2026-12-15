// Tile 5's numbers: the 12x12 diagonal at 3x, nearest against linear, counted rather than described.
//
// The tile said the diagonal "stays two-valued under nearest and becomes a coverage gradient under
// linear at 3x" - a claim with no number in it. Measured, in the two 36x36 blocks the tile draws:
//   nearest  2 distinct values - 0 and 255
//   linear   8 distinct values - 0, 28, 57, 85, 113, 142, 170, 255
//   linear   212 of 1296 pixels are neither black nor white
// so "gradient" is right: a sixth of the block is intermediate, in eight levels.
//
// THE COPY HAS TO ROUND, and this test is where that is written down. The scene's chv ends
// `let v = top * (1.0 - ty) + bot * ty; return (v + 0.5) as uint32;` - it ROUNDS. A copy that
// truncated instead produced 84, 141, 56 and 169 where the scene holds 85, 142, 57 and 170, and 104
// of the 1296 pixels differed by exactly one. That looked like a non-deterministic renderer and was a
// dropped `+ 0.5` in the instrument; the blocks are identical to the scene's once it rounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const LINEAR_VALUES = [0, 28, 57, 85, 113, 142, 170, 255];

test('scale 3x: nearest is two-valued, linear is eight levels with 212 of 1296 pixels intermediate',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-scale3x-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./scale_cases/scale3x.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const near = /nearest count=(\d+) values=([\d,]+)/.exec(out);
  const lin = /linear count=(\d+) values=([\d,]+)/.exec(out);
  const mid = /linear_mid=(\d+)/.exec(out);
  assert.ok(near && lin && mid, out);

  assert.equal(Number(near[1]), 2, `nearest magnification produced ${near[1]} distinct values, not 2: ${out}`);
  const nvals = near[2].split(',').filter(Boolean).map(Number).sort((a, c) => a - c);
  assert.deepEqual(nvals, [0, 255], `nearest values ${nvals.join(',')} are not exactly black and white`);

  assert.equal(Number(lin[1]), LINEAR_VALUES.length,
    `linear magnification produced ${lin[1]} distinct values, not ${LINEAR_VALUES.length}: ${lin[2]}`);
  const lvals = lin[2].split(',').filter(Boolean).map(Number).sort((a, c) => a - c);
  assert.deepEqual(lvals, LINEAR_VALUES, `linear values ${lvals.join(',')} are not the eight measured levels`);

  assert.equal(Number(mid[1]), 212,
    `${mid[1]} of 1296 pixels are neither black nor white; the tile's sentence says "coverage gradient" and the number behind it is 212`);
});

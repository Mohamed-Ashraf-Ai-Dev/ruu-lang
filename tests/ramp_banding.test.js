// Tile 2's numbers: the 224-row ramp counted, not described.
//
// The tile said a "224-level span is continuous when every row is its own draw: 217 distinct colours
// over the ramp box, and down the column at x=800 the green channel takes 197 distinct values across
// 220 rows with a maximum step of 1". The number 217 does not survive re-measurement at this tree:
// over the box as the scene draws it - x 710..899, y 60..283, 190x224 - the render holds 220 distinct
// colours, and down the middle column the green channel takes 200 distinct values with a maximum step
// of 1. The sentence's 197 was presumably counted over a region it did not state.
//
// So this is the third class again: a number without a region and a rule. This test states both, and
// the instrument that prints them is tests/ramp_cases/ramp.ruu - the same 224 rows, one draw each,
// on its own 190x224 canvas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('ramp: 220 distinct colours over the 190x224 box and 200 distinct greens down the column, step 1',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ramp-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./ramp_cases/ramp.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const cols = /distinct_colours=(\d+)/.exec(out);
  const green = /green_distinct=(\d+) green_max_step=(\d+)/.exec(out);
  assert.ok(cols && green, out);

  assert.equal(Number(cols[1]), 220,
    `the box holds ${cols[1]} distinct colours, not 220 - and not the 217 the tile's sentence carried, which was counted over a region it did not state`);
  assert.equal(Number(green[1]), 200, `the green channel takes ${green[1]} distinct values down the column, not 200`);
  assert.equal(Number(green[2]), 1, `the largest step between adjacent rows is ${green[2]}, not 1 - a step above 1 is banding`);
});

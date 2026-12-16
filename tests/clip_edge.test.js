// Tile 4's numbers: the clip edge is a hard column, stated as two comparisons instead of a sentence.
//
// The tile said "background at x=239, full fill at x=240, nothing in between, which is also the proof
// that a fractional clip edge cannot be expressed yet". The region is already in the sentence (two
// adjacent columns) but there was no rule and no instrument. This is both: a disc drawn unclipped and
// the same disc cut by a clip whose left edge is x=240, compared column by column over rows 30..170.
//   x=239 is the background colour in every one of those rows
//   x=240 is IDENTICAL to the unclipped disc's centre column
// so the clip removed a whole column and introduced no partial one - which is what "a hard edge, and
// no fractional clip exists" means as a measurement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('clip: x=239 is background in every row and x=240 equals the unclipped centre column',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-clip-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./clip_cases/clip.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const col = (name) => {
    const m = new RegExp(`${name} ([\\d,]+)`).exec(out);
    assert.ok(m, `no ${name} column in: ${out.slice(0, 200)}`);
    return m[1].split(',').filter(Boolean);
  };
  const bg = /bg=(\d+)/.exec(out);
  assert.ok(bg, out);

  const unclipped = col('unclipped_centre');
  const clipped = col('clipped_edge');
  const outside = col('outside');
  assert.equal(unclipped.length, 141, `the columns are ${unclipped.length} rows, not 141`);
  assert.equal(clipped.length, 141);
  assert.equal(outside.length, 141);

  const notBg = outside.filter((v) => v !== bg[1]);
  assert.equal(notBg.length, 0,
    `${notBg.length} of 141 rows at x=239 are not the background colour (first: ${notBg[0]} against bg ${bg[1]}) - the clip did not cut a whole column`);

  assert.deepEqual(clipped, unclipped,
    "the column at the clip edge differs from the unclipped disc's centre column, so the clip introduced a partial column or moved the edge");
});

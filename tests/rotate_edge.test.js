// Tile 8's numbers, on the re-laid tile: bounding-box destinations, a filtered row beside the nearest
// one, and the white area that no longer falls.
//
// THE NUMBERS MOVED AND THIS IS WHY: tile 8 used source-sized destinations, which cropped the rotated
// corners - the white area fell 900 -> 807 -> 805 -> 759 -> 755 across 0/15/16/30/45 degrees. The crop
// is now impossible (rotate_region_into refuses a destination smaller than rotate_bbox), so every
// destination is the bounding box - 30, 38, 38, 41, 43 px - and the white area stays at 900, 897, 905,
// 901, 925. The old table measured a defect; this one measures the renderer without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
// RE-PINNED when the nearest path started ROUNDING instead of truncating (main 95346151 + the rotate
// fix). The old row was 900, 897, 905, 901, 925 - it was measured through a sampler that took the
// floor of the fixed-point coordinate, which is a systematic half-pixel shift, not a choice. The
// largest movement is 45 degrees, 925 -> 882: with truncation that angle over-counted by 25 pixels
// and with rounding it under-counts by 18 against the 900 the source square holds. That residual is
// NOT the rounding - it is the centre convention, hs = size/2 = 15 for a 30 px source against
// hd = dst_side/2 = 21 for a 43 px destination, which puts the two centres half a pixel apart on a
// 30 px square. It is a separate question with its own row; these are the numbers this tree gives.
const WHITE = { 0: 900, 15: 897, 16: 905, 30: 901, 45: 925 };

// THE HYBRID'S NUMBERS, measured on this tree by swapping the two nearest lines to
// `(fx + 32768) >> 16` - rounding while the source centre stays at size/2, which is neither the
// square model nor the point model and is what main carried between 17 and 28 December. They are
// here so the sentence in this file is a GUARD and not a count. The white area MOVES under that
// swap at 15, 16 and 45 degrees, while the distinct count stays at 2 - which is why "exactly 2
// values at every non-zero angle" could never have failed on it.
const WHITE_HYBRID = { 0: 900, 15: 900, 16: 896, 30: 901, 45: 882 };

function buildAndRun(moduleRoot, dir) {
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./rotate_cases/rotate.ruu', import.meta.url).pathname;
  const out = join(dir, 'p');
  const b = spawnSync('node', [ruu, 'build', src, '-o', out, '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${moduleRoot}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(out, 'program'), [], { env: { ...process.env, GFX_DIR: dir }, cwd: dir });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  return String(r.stdout);
}

function rowsOf(out) {
  return [...out.matchAll(/(near|filt) deg=(\d+) side=(\d+) distinct=(\d+) white=(\d+) profile=([\d,\-]*)/g)]
    .map((m) => ({ tag: m[1], deg: Number(m[2]), side: Number(m[3]), distinct: Number(m[4]),
      white: Number(m[5]), prof: m[6].split(',').filter(Boolean).map(Number) }));
}

test('rotation: bbox destinations, no crop, 6 filtered values, 15 vs 16 within 1 px, and the nearest area moves when the sampler rounds',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rotate-'));
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const out = buildAndRun(gpu, d);
  const rows = rowsOf(out);
  assert.equal(rows.length, 6, out);

  const near = rows.filter((x) => x.tag === 'near');
  for (const row of near) {
    assert.equal(row.white, WHITE[row.deg],
      `deg ${row.deg}: ${row.white} white pixels, not ${WHITE[row.deg]} - with a bounding-box destination the crop is gone and the area should not fall`);
    assert.equal(row.distinct, row.deg === 0 ? 1 : 2,
      `deg ${row.deg}: ${row.distinct} values - nearest must stay at ${row.deg === 0 ? 1 : 2}. This count is NOT the guard: the truncating build at the end of this test holds the same one`);
    const min = Math.min(...row.prof.filter((v) => v >= 0));
    let prev = null;
    for (const v of row.prof) {
      if (v < 0) continue;
      if (v === min) break;
      if (prev !== null) {
        const step = v - prev;
        assert.ok(step <= 0 && step >= -1,
          `deg ${row.deg}: the descending edge stepped ${step} px in one row (${prev} -> ${v}); the claim is 0 or -1 up to 45 degrees`);
      }
      prev = v;
    }
  }

  const filt = rows.find((x) => x.tag === 'filt');
  assert.ok(filt.distinct > 2, `the filtered rotate holds ${filt.distinct} values - a staircase, not a filtered edge`);
  assert.equal(filt.distinct, 6, `the filtered rotate holds ${filt.distinct} values, not 6`);
  assert.ok(filt.white < WHITE[45],
    `the filtered block is ${filt.white} white against the nearest block's ${WHITE[45]}: the filter must spend the difference on the edge`);

  const a = near.find((x) => x.deg === 15).prof;
  const c = near.find((x) => x.deg === 16).prof;
  const diff = [];
  for (let i = 0; i < Math.min(a.length, c.length); i += 1) {
    if (a[i] !== c[i]) {
      assert.ok(Math.abs(a[i] - c[i]) <= 1,
        `row ${i}: 15 degrees puts the edge at ${a[i]} and 16 at ${c[i]} - one degree moved it more than a pixel`);
      diff.push(i);
    }
  }
  // BACK TO 8. It was 8 with the floor sampler, 7 while main rounded between 17 and 28 December, and 8
  // again now that the square model is restored - the claim is unchanged in kind (one degree moves the
  // boundary at a fifth of the rows and nowhere else) and the count follows the sampler, which is why
  // it is written down with its history rather than quietly re-pinned.
  assert.equal(diff.length, 8,
    `15 and 16 degrees differ in ${diff.length} rows of 38, not 7 - one degree of rotation moves the boundary at a fifth of the rows and nowhere else`);
  // THE GUARD, and the reason the distinct count above cannot be it. The same tree with the two
  // nearest lines swapped to rounding while the centre stays at size/2 - the hybrid main carried
  // between 17 and 28 December - has to move a number in this test, or nothing here would notice it
  // coming back.
  const mut = join(d, 'gpu-hybrid');
  cpSync(gpu, mut, { recursive: true });
  const file = join(mut, 'gfx.llvm.ruu');
  const before = readFileSync(file, 'utf8');
  const after = before
    .replace('let xnr = (fx >> 16) as int32;', 'let xnr = ((fx + 32768) >> 16) as int32;')
    .replace('let ynr = (fy >> 16) as int32;', 'let ynr = ((fy + 32768) >> 16) as int32;');
  assert.notEqual(after, before, 'the two nearest lines were not found, so the mutation changed nothing');
  writeFileSync(file, after);

  const mrows = rowsOf(buildAndRun(mut, join(d, 'mut'))).filter((x) => x.tag === 'near');
  assert.equal(mrows.length, 5, 'the hybrid build must print the same five nearest rows');
  for (const row of mrows) {
    assert.equal(row.distinct, row.deg === 0 ? 1 : 2,
      `deg ${row.deg}: the hybrid holds ${row.distinct} values, the same count as the square-model picture - which is exactly why the count cannot catch it`);
    assert.equal(row.white, WHITE_HYBRID[row.deg],
      `deg ${row.deg}: the hybrid gives ${row.white} white pixels here, not ${WHITE_HYBRID[row.deg]} - if this stops matching, the guard has stopped measuring the sampler`);
  }
  const moved = mrows.filter((row) => row.white !== WHITE[row.deg]).map((row) => row.deg);
  assert.deepEqual(moved, [15, 16, 45],
    `the hybrid moved the white area at ${JSON.stringify(moved)} degrees; the guard needs it to move at 15, 16 and 45`);
});

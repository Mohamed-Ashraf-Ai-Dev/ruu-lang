// Tile 8's numbers: the first claim rotation has ever had, in three parts.
//
// rotate_region maps each destination pixel back to a source pixel (nearest), so:
//   1. the leading edge of a rotated square is monotone NON-INCREASING in y and steps by 0 or -1 in
//      every row, for every angle up to 45 degrees - which is where tan(45) = 1 px per row stops
//      being true, so the range is part of the claim and not an accident;
//   2. the block holds exactly two values at 15 and 16 degrees and one at 0 - white and background,
//      no blend - because a nearest rotation is ALIASED. At 30 and 45 degrees this instrument's small
//      canvas makes a corner sample fall outside the canvas, which reads as black and makes a third
//      value; that is the instrument's canvas size, not the rotation, and the scene's 1440x1000 canvas
//      reports 2 at every non-zero angle;
//   3. 15 against 16 degrees - the pair that makes this about rotation rather than about one angle -
//      the two edge profiles differ in 3 of 30 rows and never by more than 1 px. One degree of
//      rotation moves the boundary at three rows and nowhere else: no seam, no shimmer.
// And the white area falls as the angle grows - 900, 807, 805, 759, 755 - because the destination is
// the same 30x30 square and a rotated square's bounding box is larger, so the corners are cropped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const WHITE = { 0: 900, 15: 807, 16: 805, 30: 759, 45: 755 };

test('rotation: monotone edge with 0/-1 steps to 45 degrees, two values, and 15 vs 16 within 1 px',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'needs RUU_ZIG and the host shim' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-rotate-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./rotate_cases/rotate.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d }, cwd: d });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);

  const rows = [...out.matchAll(/deg=(\d+) distinct=(\d+) white=(\d+) profile=([\d,\-]*)/g)]
    .map((m) => ({ deg: Number(m[1]), distinct: Number(m[2]), white: Number(m[3]),
      prof: m[4].split(',').filter(Boolean).map(Number) }));
  assert.equal(rows.length, 5, out);

  for (const row of rows) {
    assert.equal(row.prof.length, 30, `deg ${row.deg}: profile has ${row.prof.length} rows, not 30`);
    // The profile is a V: the edge of one side descends to the row where the square's left corner
    // reaches the block's edge, then the opposite corner enters and it rises again. The claim is about
    // the DESCENDING side, because that is the side a straight-edge claim is about; the rise is the
    // crop, and its steps are larger exactly where a corner crosses the destination boundary.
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
    assert.equal(row.white, WHITE[row.deg],
      `deg ${row.deg}: ${row.white} white pixels, not ${WHITE[row.deg]} - the crop changes with the angle and this is what it costs`);
  }

  assert.equal(rows[0].distinct, 1, 'an unrotated white square holds one value');
  assert.equal(rows[1].distinct, 2, `15 degrees holds ${rows[1].distinct} values: a nearest rotation must not blend`);
  assert.equal(rows[2].distinct, 2, `16 degrees holds ${rows[2].distinct} values: a nearest rotation must not blend`);

  const a = rows.find((x) => x.deg === 15).prof;
  const c = rows.find((x) => x.deg === 16).prof;
  const diff = [];
  for (let i = 0; i < 30; i += 1) {
    if (a[i] !== c[i]) {
      assert.ok(Math.abs(a[i] - c[i]) <= 1,
        `row ${i}: 15 degrees puts the edge at ${a[i]} and 16 degrees at ${c[i]} - one degree moved it more than a pixel`);
      diff.push(i);
    }
  }
  assert.equal(diff.length, 3,
    `15 and 16 degrees differ in ${diff.length} rows (${diff.join(',')}), not 3 - one degree of rotation should move the boundary at three rows and nowhere else`);
});

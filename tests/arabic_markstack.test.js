import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Mark-on-mark stacking is relative to the mark below, not to the baseline.
//
// String: "مُحَمَّدٌ رَسُولُ اللَّهِ" (corpus #10) has the same pair twice: shadda (U+0651) with the raised
// fatha (U+064E) stacked on it. The font's own GPOS places the pair, in font units (upem 1000, y up):
// the shadda's MarkBasePos anchor sits 215 units below the baseline on one of the two words and on it
// on the other, and MarkMarkPos puts the fatha 51 units above the shadda. So the fatha follows the
// shadda rather than the baseline - 51 above it on the first word and 215-51 = 164 on the second.
// HarfBuzz 15.0.0 reports exactly those (tests/arabic_hb/hb_reference_64px.txt, string 10). The
// layout dumps y with screen y down, in 1/256 px.
//
// The two marks are selected by what the shaper emits for them, not by a glyph id written down here:
// markstacktest.ruu shapes a minimal "بَّ" (beh + shadda + fatha) and prints the two mark ids it gets,
// because a fatha stacked on a shadda is a different glyph from a plain fatha. Ids move with the
// font's coverage, and a test that hardcoded them broke on the last font change and would break
// again on the next one.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const app = join(root, 'examples', 'kit-demo-ar', 'markstacktest.ruu');
const px = (u) => (u * 64 * 256) / 1000;   // font units -> 1/256 px at 64 px

test('stacked mark sits on the mark below it, wherever that mark is', () => {
  const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', app], { encoding: 'utf8', cwd: root, timeout: 300000 });
  assert.equal(r.status, 0, r.stderr);
  const g = r.stdout.split('\n').filter((l) => /^-?\d+ -?\d+ -?\d+$/.test(l)).map((l) => l.split(' ').map(Number));
  // The two mark ids come from the minimal probe the fixture shapes, so this test states which marks
  // it is about and not which ids this build assigned.
  const ids = /^probe shadda (\d+) fatha (\d+)$/m.exec(r.stdout);
  assert.ok(ids, `the fixture must report the ids it shaped for "بَّ", got: ${JSON.stringify(r.stdout.slice(0, 200))}`);
  const shaddaGid = Number(ids[1]), fathaGid = Number(ids[2]);
  assert.notEqual(shaddaGid, 0, 'the probe must emit a shadda glyph');
  assert.notEqual(fathaGid, 0, 'the probe must emit a fatha glyph');
  assert.equal(g.length, 25, 'string #10 lays out 25 glyphs');
  const shadda = g.filter((e) => e[0] === shaddaGid), fatha = g.filter((e) => e[0] === fathaGid);
  assert.equal(shadda.length, 2); assert.equal(fatha.length, 2);
  const tol = 2;   // 1/256 px steps: two of them, rounding of the scaled anchors only
  // logical order: "محمد" first (shadda on y=0), "الله" last (shadda lowered 215)
  assert.ok(Math.abs(shadda[0][2] - 0) <= tol, `first-word shadda y ${shadda[0][2]}`);
  assert.ok(Math.abs(fatha[0][2] - px(-51)) <= tol, `first-word fatha y ${fatha[0][2]}, want ${px(-51)}`);
  assert.ok(Math.abs(shadda[1][2] - px(215)) <= tol, `last-word shadda y ${shadda[1][2]}`);
  assert.ok(Math.abs(fatha[1][2] - px(215 - 51)) <= tol, `last-word fatha y ${fatha[1][2]}, want ${px(164)} (shadda y plus the 51 unit mark-mark anchor delta)`);
});

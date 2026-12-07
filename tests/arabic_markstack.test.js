import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Mark-on-mark stacking is relative to the mark below, not to the baseline.
//
// String: "مُحَمَّدٌ رَسُولُ اللَّهِ" (corpus #10) has the same pair twice: shadda (glyph g97, gid 96 in
// the shipped full-Arabic subset) with the raised fatha (glyph g1439, gid 1194) stacked on it. Those
// ids were 79 and 1166 in the old kit charset; they follow the subset's glyph order, so they move with
// the font. The font's own GPOS gives, in font units (upem 1000, y up):
//   MarkBasePos lookup 25: shadda anchor (208,801); base glyph g1347 anchor (73,586)
//     -> shadda sits 801-586 = 215 below the baseline (y = -215)  [first word, "محمد"]
//   MarkBasePos lookup 25: same shadda on g4487, base anchor y 801 -> y = 0  [last word]
//   MarkMarkPos lookup 28: base-mark anchor (200,1003), mark anchor (0,952) -> fatha is 1003-952 = 51 above the shadda
// so fatha y = -215 + 51 = -164 on the last word ("الله") and 0 + 51 = 51 on the first ("محمد"). HarfBuzz 15.0.0 reports
// exactly those (tests/arabic_hb/hb_reference_64px.txt, string 10). The layout dumps y with screen y down, in 1/256 px.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const app = join(root, 'examples', 'kit-demo-ar', 'markstacktest.ruu');
const px = (u) => (u * 64 * 256) / 1000;   // font units -> 1/256 px at 64 px

test('stacked mark sits on the mark below it, wherever that mark is', () => {
  const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', app], { encoding: 'utf8', cwd: root, timeout: 300000 });
  assert.equal(r.status, 0, r.stderr);
  const g = r.stdout.split('\n').filter((l) => /^-?\d+ -?\d+ -?\d+$/.test(l)).map((l) => l.split(' ').map(Number));
  assert.equal(g.length, 25, 'string #10 lays out 25 glyphs');
  // The two ids are glyph ids in the shipped subset. The shadda is 96 in both builds; the fatha moved
  // 1194 -> 1231 with the Extended-A rebuild (5302 -> 5387 glyphs), re-derived by glyph name (g1439),
  // not by fitting the number to the expectation: the anchors it reads are unchanged.
  const shadda = g.filter((e) => e[0] === 96), fatha = g.filter((e) => e[0] === 1231);
  assert.equal(shadda.length, 2); assert.equal(fatha.length, 2);
  const tol = 2;   // 1/256 px steps: two of them, rounding of the scaled anchors only
  // logical order: "محمد" first (shadda on y=0), "الله" last (shadda lowered 215)
  assert.ok(Math.abs(shadda[0][2] - 0) <= tol, `first-word shadda y ${shadda[0][2]}`);
  assert.ok(Math.abs(fatha[0][2] - px(-51)) <= tol, `first-word fatha y ${fatha[0][2]}, want ${px(-51)}`);
  assert.ok(Math.abs(shadda[1][2] - px(215)) <= tol, `last-word shadda y ${shadda[1][2]}`);
  assert.ok(Math.abs(fatha[1][2] - px(215 - 51)) <= tol, `last-word fatha y ${fatha[1][2]}, want ${px(164)} (shadda y plus the 51 unit mark-mark anchor delta)`);
});

// The wide Arabic asset and the app font are THE SAME BYTES as of d2c8a053, and this test keeps that
// fact and its numbers honest rather than the older story.
//
// tests/arabic_hb/wide/amiri_subset_wide.ttf covers U+0600-06FF, U+0750-077F, U+08A0-08FF and
// U+1EE00-1EFFF. The series needed those ranges ON THE DEVICE - the ayah ring's marks and the
// Extended-A stack are drawn by the app, not by an evidence fixture - so 3df1b6e7 widened the shipped
// face and d2c8a053 made examples/kit-demo-ar/amiri_subset.ttf the --font-full build. Both files now
// hash to 33df3455e8d1a3b75709715956b8a4d2c2079d0afe35a07e34faf589a9d76d88 at 414336 B, so the
// audit's "added" column is 0 for every range BY CONSTRUCTION: it is comparing the face with itself.
// What this file still proves is the thing worth proving - the face the app carries has those four
// ranges, and its own sha and glyph count are the ones measured - and the numbers below are that
// measurement rather than a superset claim. The old paragraph here said the asset "is not swapped
// into the four font_data.ruu modules"; it was swapped, and a comment that says otherwise is how the
// 230/0/0 numbers survived two commits past the change that moved them.
//
// The audit reads the asset with fontTools and shapes with uharfbuzz, so it needs no Ruu backend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const audit = new URL('../tools/arabic_wide_audit.py', import.meta.url).pathname;

const run = spawnSync('python3', [audit], { encoding: 'utf8', timeout: 120000, cwd: root });
const out = (run.stdout || '') + (run.stderr || '');

test('wide subset: audit passes and the asset is the one that was measured', () => {
  assert.equal(run.status, 0, out.slice(-900));
  assert.match(out, /^wide asset: 414336 B, sha256 33df3455/m, out.slice(-900));
  assert.match(out, /wide font: 5681 glyphs, cmap 1493/, out.slice(-900));
  assert.match(out, /^ALL PASS$/m, out.slice(-900));
});

test('wide subset: the paragraph that shipped with boxes draws with no .notdef', () => {
  // 67 glyphs, none of them glyph 0 - the same count the shipped font gives in kitfont_notdef.test.js
  assert.match(out, /paragraph that shipped with boxes\s+glyphs\s+67 notdef 0/, out.slice(-900));
  assert.match(out, /decimal separator\s+glyphs\s+4 notdef 0/, out.slice(-900));
  assert.match(out, /Quranic annotation\s+glyphs\s+17 notdef 0/, out.slice(-900));
});

test('wide subset: coverage counted from the fonts, so the number belongs to the asset', () => {
  // Counted from the two cmaps and not from the Unicode database. The old enumeration asked the
  // interpreter which codepoints were assigned, so the same 414336 B file read 84 assigned / 37 wide
  // under Unicode 13 and 96 / 38 under Unicode 15 - a number that moved when the toolchain moved. The
  // two cmaps are now the same file's (d2c8a053), so "shipped" equals "wide" and "added" is 0: what is
  // pinned is that the face the app carries covers all four ranges at these counts, and the
  // interpreter's version is printed as provenance only.
  assert.match(out, /Arabic\s+wide\s+255\s+shipped\s+255\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Extended-A\s+wide\s+38\s+shipped\s+38\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Math\s+wide\s+143\s+shipped\s+143\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Supplement\s+wide\s+48\s+shipped\s+48\s+added\s+0/, out.slice(-900));
  assert.match(out, /provenance: unicodedata \d+\.\d+\.\d+ \(printed, not counted\)/, out.slice(-900));
});

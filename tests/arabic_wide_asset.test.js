// The wide Arabic subset is an evidence asset, not the app font. This test keeps its numbers honest.
//
// tests/arabic_hb/wide/amiri_subset_wide.ttf covers U+0600-06FF, U+0750-077F, U+08A0-08FF and
// U+1EE00-1EFFF on top of the shipped ranges. It is not swapped into the four font_data.ruu
// modules: it costs +123 KiB in an APK and standard Arabic, Persian and Urdu are already inside the
// shipped subset (tests/arabic_hb/wide/README.md has the cost table). What it buys is proof that
// the pipeline can carry those ranges, and a font to judge when someone needs them.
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
  // family's ceiling is what RUU_AMIRI_FULL adds; what is pinned here is what this build carries and
  // what the shipped font carries, and the interpreter's version is printed as provenance only.
  // The shipped face is now the --font-full build, so "added" is 0 in every row: the wide asset and
  // the shipped font carry the same coverage, and this test is what says so if either moves alone.
  assert.match(out, /Arabic\s+wide\s+255\s+shipped\s+255\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Extended-A\s+wide\s+38\s+shipped\s+38\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Math\s+wide\s+143\s+shipped\s+143\s+added\s+0/, out.slice(-900));
  assert.match(out, /Arabic Supplement\s+wide\s+48\s+shipped\s+48\s+added\s+0/, out.slice(-900));
  assert.match(out, /provenance: unicodedata \d+\.\d+\.\d+ \(printed, not counted\)/, out.slice(-900));
});

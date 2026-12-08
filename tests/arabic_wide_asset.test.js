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
  assert.match(out, /^wide asset: 393728 B, sha256 be57a462/m, out.slice(-900));
  assert.match(out, /wide font: 5530 glyphs, cmap 1350/, out.slice(-900));
  assert.match(out, /^ALL PASS$/m, out.slice(-900));
});

test('wide subset: the paragraph that shipped with boxes draws with no .notdef', () => {
  // 67 glyphs, none of them glyph 0 - the same count the shipped font gives in kitfont_notdef.test.js
  assert.match(out, /paragraph that shipped with boxes\s+glyphs\s+67 notdef 0/, out.slice(-900));
  assert.match(out, /decimal separator\s+glyphs\s+4 notdef 0/, out.slice(-900));
  assert.match(out, /Quranic annotation\s+glyphs\s+17 notdef 0/, out.slice(-900));
});

test('wide subset: coverage is the family\'s ceiling, not the subset\'s', () => {
  // 37 of the 84 assigned Extended-A codepoints: the other 47 are absent from the full Amiri face,
  // so a subset that reported fewer than 37 would be losing something the family has.
  assert.match(out, /Arabic Extended-A\s+assigned\s+84\s+shipped\s+0\s+wide\s+37\s+added\s+37/,
    out.slice(-900));
  assert.match(out, /Arabic Math\s+assigned\s+143\s+shipped\s+0\s+wide\s+143\s+added\s+143/,
    out.slice(-900));
  assert.match(out, /Arabic Supplement\s+assigned\s+48\s+shipped\s+48\s+wide\s+48\s+added\s+0/,
    out.slice(-900));
});

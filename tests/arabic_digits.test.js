import test from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Digits from the Arabic block are numbers, not strong characters.
//
// UAX#9: a paragraph with no strong character resolves to level 0 (P2/P3), so a string made only of
// Arabic-Indic digits is laid out left to right and reads in logical order: the first digit is leftmost.
// In an RTL paragraph the same digits take an even (2) level, so the run still displays left to right
// inside the sentence (I1/I2).
//
// Before the fix, kittext::strong_dir tested `cp >= 1424 && cp <= 1983` before anything else, and that
// Arabic range swallows U+0660-0669 (1632-1641) and U+06F0-06F9 (1776-1785). The digits were called
// strong RTL, took level 1, and shape::layout_rtl placed the run right to left, so "١٢٣٤٥٦٧٨٩٠" came out
// with the 1 at the right. These tests fail on that code and pass with the digit ranges excluded.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const app = join(root, 'examples', 'kit-demo-ar', 'digitstest.ruu');

// "<idx> <gid> <x> <y> ..." per string, logical order, x and y in 1/256 px.
function layout() {
  const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', app], { encoding: 'utf8', cwd: root, timeout: 300000 });
  assert.equal(r.status, 0, r.stderr);
  const rows = r.stdout.split('\n').filter((l) => /^\d+ (-?\d+ -?\d+ -?\d+ )+-?\d+ -?\d+ -?\d+$/.test(l.trim()));
  const out = [];
  for (const row of rows) {
    const f = row.trim().split(' ').map(Number);
    const g = [];
    for (let k = 1; k + 2 < f.length + 1; k += 3) g.push([f[k], f[k + 1], f[k + 2]]);
    out[f[0]] = g;
  }
  return out;
}

function assertLeftToRight(g, from, to, label) {
  for (let k = from + 1; k < to; k += 1) {
    assert.ok(g[k][1] > g[k - 1][1], `${label}: glyph ${k} x ${g[k][1]} is not right of glyph ${k - 1} x ${g[k - 1][1]} (logical order must run left to right)`);
  }
}

const l = layout();

test('#38: Arabic-Indic digits alone read left to right, first digit leftmost', () => {
  const g = l[0];
  assert.equal(g.length, 10, 'ten digits');
  assertLeftToRight(g, 0, 10, '#38');
});

test('#39: Extended Arabic-Indic digits alone read left to right', () => {
  const g = l[1];
  assert.equal(g.length, 10, 'ten digits');
  assertLeftToRight(g, 0, 10, '#39');
});

test('digits with a neutral between them keep logical order', () => {
  const g = l[2];
  assert.equal(g.length, 5, 'two digits, a space, two digits');
  assertLeftToRight(g, 0, 5, 'digits and a space');
});

test('digits inside an RTL sentence read left to right inside it', () => {
  const g = l[3];
  assert.equal(g.length, 16, 'the sentence shapes to 16 glyphs');
  // "سنة ٢٠٢٤ ميلادية": the four digits sit after the first space, glyphs 4..7.
  assertLeftToRight(g, 4, 8, 'digits in a sentence');
  // the sentence itself is still RTL: its first letter is the rightmost glyph
  assert.ok(g[0][1] > g[g.length - 1][1], 'first letter of the sentence is rightmost');
});

// The separator glyph is gid 0 (.notdef): the subset font in examples/kit-demo-ar carries no U+066B.
// What is under test is the level, not the outline: the separator belongs to the number (class AN), so
// it takes the number's level and the whole number stays in logical order. Before the fix it was treated
// as strong RTL, split the number into two runs, and the digits after it were placed to its left.
test('a decimal separator stays inside the number it belongs to', () => {
  const g = l[5];
  assert.equal(g.length, 6, 'three digits, the separator, two digits');
  assertLeftToRight(g, 0, 6, 'digits with a decimal separator');
});

test('the separator keeps the number in order inside a sentence', () => {
  const g = l[6];
  assert.equal(g.length, 18, 'the sentence shapes to 18 glyphs');
  assertLeftToRight(g, 4, 9, 'number with a separator in a sentence');
});

test('the ASCII-digit twin is unchanged in order', () => {
  const g = l[4];
  assert.equal(g.length, 16, 'the sentence shapes to 16 glyphs');
  assertLeftToRight(g, 4, 8, 'ASCII digits in a sentence');
});

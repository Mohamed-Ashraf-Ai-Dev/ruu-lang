// Shaping on a face Amiri cannot stand in for: Scheherazade New, embedded as a test fixture.
//
// Why a second face at all: Amiri 1.002 has neither uni0647.fina.allah nor the shadda-kasra ligature
// uni0651064E, so the 360-string parity suite is green on the cases Amiri contains and silent on the
// ones it does not. These nine strings are the cases it does not contain, and each fails on the
// shaping code as it stood before the two fixes they were written for:
//   - the Allah final heh needs a nested context lookup to match earlier in its parent's matched
//     span; forward-only matching left the plain uni0647.fina.
//   - the shadda-kasra ligature needs GDEF markGlyphSetsDef, which was read at GDEF+8 (the caret list
//     offset) instead of +12, so every mark looked like it was outside the filtering set.
//   - the kashida needs the calt feature, which HarfBuzz applies by default and our fixed stage list
//     did not, so three strings came out with a bare join where the font asks for a tatweel.
//
// EXPECTED is HarfBuzz's glyph-for-glyph output for this fixture on the same strings. HarfBuzz is the
// oracle; these ids belong to this face, so they mean nothing beside another one. Regenerate EXPECTED
// from HarfBuzz if the fixture ever changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const ZIG = process.env.RUU_ZIG;
const root = new URL('..', import.meta.url).pathname;
if (!ZIG) {
  throw new Error('the candidate-face shaping test needs RUU_ZIG (the zig compiler); it is unset');
}

const FIXTURE = join(root, 'tests/fixtures/scheherazade/ScheherazadeNew-Regular.ttf');
const FIXTURE_SHA = '794bac8dc9e83d1d620bc471ea694f5f31d0965ce8006490a79dfc51a2d283b3';
const ALLAH_HEH = 1576;   // uni0647.fina.allah
const MARK_LIG = 1674;    // uni0651064E
const KASHIDA = 1315;     // absAutoKashida, inserted by calt

const STRINGS = [
  "بسم الله الرحمن الرحيم",
  "السلام عليكم ورحمة الله وبركاته",
  "لا إله إلا الله",
  "مُحَمَّدٌ رَسُولُ اللَّهِ",
  "كَتَبَ الْوَلَدُ الدَّرْسَ",
  "عَلَّمَ",
  "إِنَّ",
  "سَّؑ",
  "محمدؐ رسول الله",
  "ٹچڑل",
  "كڑظ",
  "هـجنڑ"
];

const EXPECTED = [ [ 311, 590, 1065, 1, 1569, 1573, 1575, 1669, 1576, 1, 242, 899, 549, 443, 1066, 1089, 1, 242, 899, 549, 443, 1221, 1065 ], [ 242, 899, 590, 931, 1064, 1, 687, 898, 1221, 798, 1065, 1, 1176, 548, 443, 1066, 1173, 1, 1569, 1573, 1575, 1669, 1576, 1, 1176, 311, 549, 799, 243, 331, 1143 ], [ 930, 1, 242, 1336, 899, 1143, 1, 242, 1336, 930, 1, 1569, 1573, 1575, 1669, 1576 ], [ 1067, 1343, 442, 1342, 1066, 1674, 501, 1338, 1, 548, 1342, 591, 1343, 1177, 896, 1343, 1, 1569, 1573, 1575, 1674, 1576, 1346 ], [ 799, 1342, 330, 1342, 309, 1342, 1, 242, 899, 1349, 1177, 1342, 899, 1342, 501, 1343, 1, 242, 899, 501, 1674, 548, 1349, 588, 1342 ], [ 687, 1342, 898, 1674, 1065, 1342 ], [ 242, 1336, 1346, 1088, 1674 ], [ 588, 1674, 1320 ], [ 1067, 442, 1066, 501, 1319, 1, 548, 591, 1177, 896, 1, 1569, 1573, 1575, 1669, 1576 ], [ 351, 418, 1315, 555, 896 ], [ 799, 1315, 555, 672 ], [ 1145, 1313, 414, 1090, 1315, 555 ] ];

let cache = null;
function shaped() {
  if (cache) return cache;
  const d = mkdtempSync(join(tmpdir(), 'ruu-cand-'));
  const font = readFileSync(FIXTURE);
  assert.equal(createHash('sha256').update(font).digest('hex'), FIXTURE_SHA,
    'the Scheherazade fixture changed: regenerate EXPECTED from HarfBuzz before touching this line');
  const chunks = font.toString('base64').match(/.{1,7000}/g).map((c) => '    "' + c + '",').join('\n');
  writeFileSync(join(d, 'cand_font.ruu'),
    'pub fn chunks() -> Vec<string> {\n  return Vec::from([\n' + chunks + '\n  ]);\n}\n');
  writeFileSync(join(d, 'cand_strings.ruu'),
    'pub fn all() -> Vec<string> {\n  return Vec::from([\n' +
    STRINGS.map((s) => '    "' + s.replace(/"/g, '\\"') + '",').join('\n') + '\n  ]);\n}\n');
  const b = spawnSync('node', [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/kit/candidate_shape.ruu'),
    '-o', join(d, 'p'), '--backend=llvm', '--module-root=' + d], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const rows = [];
  for (const line of r.stdout.split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'S') rows[Number(p[1])] = p.slice(2).filter(Boolean).map(Number);
  }
  cache = rows;
  return cache;
}

test('the Allah chain produces uni0647.fina.allah on a face that has it', () => {
  const rows = shaped();
  for (const i of [0, 1, 2, 8]) {
    assert.ok(rows[i] && rows[i].includes(ALLAH_HEH),
      'string ' + i + ': expected the Allah final heh (' + ALLAH_HEH + '), got ' + JSON.stringify(rows[i]));
  }
});

test('the shadda-kasra ligature is applied on a face that has it', () => {
  const rows = shaped();
  for (const i of [3, 4, 5, 6, 7]) {
    assert.ok(rows[i] && rows[i].includes(MARK_LIG),
      'string ' + i + ': expected the shadda-kasra ligature (' + MARK_LIG + '), got ' + JSON.stringify(rows[i]));
  }
});

test('calt inserts the kashida where the font asks for it', () => {
  const rows = shaped();
  for (const i of [9, 10, 11]) {
    assert.ok(rows[i] && rows[i].includes(KASHIDA),
      'string ' + i + ': expected the calt kashida (' + KASHIDA + '), got ' + JSON.stringify(rows[i]));
  }
});

test('every string matches the HarfBuzz reference for this face', () => {
  const rows = shaped();
  for (let i = 0; i < EXPECTED.length; i++) {
    assert.deepEqual(rows[i], EXPECTED[i], 'string ' + i + ' differs from HarfBuzz');
  }
});

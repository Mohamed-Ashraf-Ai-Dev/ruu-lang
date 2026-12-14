// BIDI_HID is the list of codepoints the shaper keeps for joining context and then hides. It is
// hand-maintained, and it was wrong in a way nobody could see from the source: it held U+06DD and
// U+0600-U+0604, which the face this shaper ships DRAWS. Hiding one deleted the mark before the
// shaper saw it, so the number that belongs inside the mark came out as plain digits beside nothing -
// ours [113] against HarfBuzz [237 4846] for the ayah, ours [112] against [16 4907] for U+0600.
//
// A list that has been wrong once gets wrong again, and the next one would be found by a person
// looking at a screen. So this test holds the list to the property it claims:
//
//   1. every entry is Default_Ignorable_Code_Point - read from node's own Unicode data, so there is no
//      second table to keep in step - except a prepended concatenation mark or a Unicode space the
//      face does not draw. Each one is proved not-drawn in the same run, from the face's own cmap.
//   2. no prepended concatenation mark the face DOES draw is in the list. This is the half that would
//      have caught U+06DD and U+0600-U+0604 before anyone saw them on a screen.
//
// The prepended concatenation mark class is the whole reason the list can be wrong this way: Unicode
// excludes those Cf characters from Default_Ignorable_Code_Point, and a list copied from "Cf means
// ignorable" swallows them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const src = readFileSync(join(root, 'compiler/stdruu/bidi.ruu'), 'utf8');
const m = /var BIDI_HID: Vec<int64> = Vec::from\(\[([\s\S]*?)\]\);/.exec(src);
assert.ok(m, 'bidi.ruu must declare BIDI_HID as a Vec::from([...]) of codepoints');
const hidden = m[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);

// The prepended concatenation marks of the standard: Cf characters Unicode keeps out of
// Default_Ignorable_Code_Point because they are drawn as a mark with something inside them.
const PREPENDED = [0x0600, 0x0601, 0x0602, 0x0603, 0x0604, 0x0605, 0x06dd, 0x070f, 0x0890, 0x0891,
  0x08e2, 0x110bd, 0x110cd];

// Two kinds of entry are not default-ignorable and are kept anyway. Both are decided by the face, in
// this run, so an entry cannot be parked here on the strength of a sentence:
//
//   a prepended concatenation mark the face has no glyph for (cmap .notdef): hiding it and drawing
//   .notdef are the same visible outcome, and hiding is the better of the two;
//   a Unicode space the face has no glyph for: HarfBuzz draws those through its space fallback (U+205F
//   comes out as the space glyph with a 222-unit advance, 4/18 em at upem 1000), which this shaper does
//   not implement, so hiding is the closest behaviour available and .notdef at 364 units is worse.
//   That gap is real and is not this list's to fix; it is reported, not papered over.
const isSpace = (cp) => /^\p{Zs}$/u.test(String.fromCodePoint(cp)) || cp === 0x2028 || cp === 0x2029;

const ignorable = (cp) => /^\p{Default_Ignorable_Code_Point}$/u.test(String.fromCodePoint(cp));

// The face's own answer for every codepoint this test asks about: its cmap glyph id, 0 for .notdef.
const asked = [...new Set([...PREPENDED, ...hidden.filter((cp) => !ignorable(cp))])].sort((a, b) => a - b);
const gid = new Map();
{
  const d = mkdtempSync(join(tmpdir(), 'ruu-bidihid-'));
  for (const f of ['ttf.ruu', 'gsub.ruu', 'shape.ruu', 'bidi.ruu', 'arabic_data.ruu', 'liga_data.ruu'])
    copyFileSync(join(root, 'compiler/stdruu', f), join(d, f));
  const cps = asked.join(', ');
  writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'bidi_hidden', version: '0.1.0', entry: 'prog.ruu' }));
  writeFileSync(join(d, 'prog.ruu'), `import ttf;

fn main() {
  match fs::read_bytes("examples/kit-demo-ar/amiri_subset.ttf") {
    Ok(b) => {
      let f = ttf::parse(b);
      var cps: Vec<int64> = Vec::from([${cps}]);
      var i: uint64 = 0;
      while i < cps.len() {
        print("GID " + to_string(cps[i]) + " " + to_string(ttf::glyph_id(f, cps[i])));
        i += 1;
      }
    }
    Err(e) => { print("ERR " + e.message); }
  }
}
`);
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(d, 'prog.ruu')],
    { cwd: root, encoding: 'utf8', timeout: 300000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  for (const l of String(r.stdout).split('\n')) {
    if (!l.startsWith('GID ')) continue;
    const [, cp, g] = l.split(' ');
    gid.set(Number(cp), Number(g));
  }
  assert.equal(gid.size, asked.length, 'the face must answer for every codepoint asked about: ' + String(r.stdout));
}

const hex = (cp) => 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');

test('BIDI_HID is sorted and unique, which its binary search needs', () => {
  for (let i = 1; i < hidden.length; i += 1)
    assert.ok(hidden[i] > hidden[i - 1], `${hex(hidden[i])} follows ${hex(hidden[i - 1])}: BIDI_HID must be strictly ascending`);
});

test('every BIDI_HID entry is default-ignorable, or something the face does not draw', () => {
  const bad = [];
  for (const cp of hidden) {
    if (ignorable(cp)) continue;
    if (gid.get(cp) === 0 && (PREPENDED.includes(cp) || isSpace(cp))) continue;
    bad.push(`${hex(cp)} (default_ignorable=${ignorable(cp)}, face gid=${gid.get(cp)})`);
  }
  assert.deepEqual(bad, [], 'hidden codepoints that are neither default-ignorable nor undrawn by the face:\n  ' + bad.join('\n  '));
});

test('no prepended concatenation mark the face draws is hidden', () => {
  const bad = [];
  for (const cp of PREPENDED) {
    const g = gid.get(cp);
    if (g === 0) continue;                       // not in this face: hiding it is not a visible choice
    if (hidden.includes(cp)) bad.push(`${hex(cp)} is drawn by the face (gid ${g}) and is in BIDI_HID`);
  }
  assert.deepEqual(bad, [], bad.join('\n'));
});

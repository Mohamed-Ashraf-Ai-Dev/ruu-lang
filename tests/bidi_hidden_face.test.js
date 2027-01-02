// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// THE HIDDEN LIST IS A BIDI CONCERN, CONSULTED BY THE SHAPER. It holds five prepended concatenation marks
// (U+0605, U+070F, U+0890, U+0891, U+08E2) that Unicode keeps OUT of Default_Ignorable_Code_Point, and the
// shaper used to remove them before the font was ever asked. The platform face DRAWS them - U+0605 / U+0890 /
// U+0891 / U+08E2 are cmap gids 220 / 216 / 213 / 194 there - so a mark the font had was deleted and the
// number that belongs inside it came out beside nothing, and for U+08E2 the digits fell back to their plain
// forms. shape::hidden_for_face now hides a prepended mark only when the loaded face answers .notdef for it.
//
// WHAT THIS TEST CAN AND CANNOT SEE, stated because the difference is the whole point. Every font asset in
// this tree is a SUBSET that draws none of the four, so on a host the correct answer is still "hidden", and
// that is what this asserts - THE REGRESSION GUARD: the fix must not start drawing a box where the face has
// nothing. The direction that proves the fix needs a face that DOES draw them, which is the platform face and
// exists only on a device; that assertion lives in examples/kit-demo-ar/prepended_marks.ruu, run on the
// emulator, not here. A host test that passed for the right reason about the wrong face is the shape this
// row was found by, so it is worth saying in the file rather than discovering again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// The five prepended marks BIDI_HID carries, and two default-ignorable points that must stay hidden
// whatever the face says.
const PREPENDED = [0x0605, 0x070f, 0x0890, 0x0891, 0x08e2];
const IGNORABLE = [0x200b, 0x200d];
const FACES = ['examples/kit-demo-ar/amiri_subset.ttf', 'tests/arabic_hb/wide/amiri_subset_wide.ttf'];

test('a prepended mark the face cannot draw stays hidden, and a default-ignorable one always does', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-bidiface-'));
  try {
    for (const f of ['ttf.ruu', 'gsub.ruu', 'shape.ruu', 'bidi.ruu', 'arabic_data.ruu', 'liga_data.ruu'])
      copyFileSync(join(root, 'compiler/stdruu', f), join(d, f));
    const cps = [...PREPENDED, ...IGNORABLE];
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'bidi_face', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), `import ttf;
import shape;

fn main() {
  var faces: Vec<string> = Vec::from([${FACES.map((f) => JSON.stringify(f)).join(', ')}]);
  var cps: Vec<int64> = Vec::from([${cps.join(', ')}]);
  var i: uint64 = 0;
  while i < faces.len() {
    match fs::read_bytes(faces[i]) {
      Ok(b) => {
        let f = ttf::parse(b);
        var j: uint64 = 0;
        while j < cps.len() {
          print("HID " + to_string(i) + " " + to_string(cps[j]) + " " + to_string(ttf::glyph_id(f, cps[j])) + " " + to_string(shape::hidden_for_face(f, cps[j])));
          j += 1;
        }
      }
      Err(e) => { print("ERR " + e.message); }
    }
    i += 1;
  }
}
`);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(d, 'prog.ruu')],
      { cwd: root, encoding: 'utf8', timeout: 300000 });
    assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
    const rows = String(r.stdout).split('\n').filter((l) => l.startsWith('HID ')).map((l) => l.split(' ').slice(1));
    assert.equal(rows.length, FACES.length * cps.length, 'every face must answer for every codepoint:\n' + String(r.stdout));
    for (const [face, cp, gid, hidden] of rows) {
      const c = Number(cp);
      const g = Number(gid);
      assert.equal(hidden, 'true', `U+${c.toString(16).toUpperCase()} must stay hidden on ${FACES[Number(face)]} (cmap gid ${g})`);
      if (PREPENDED.includes(c)) assert.equal(g, 0, `this fixture is only meaningful on a face with no glyph for U+${c.toString(16).toUpperCase()}`);
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

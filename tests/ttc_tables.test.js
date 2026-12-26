// A FACE INSIDE A COLLECTION IS A FACE, AND THE SECOND FACE IS A DIFFERENT FACE.
//
// gsub::find_table scanned the table directory at offset 0 of the bytes, which is the sfnt directory
// only for a plain .ttf. On a collection (.ttc) offset 0 is the 'ttcf' header, so the table count read
// the collection's major version (1) and the one "record" it then scanned was the first face offset,
// not a table record: GSUB and GDEF both came back 0, with no error. The Arabic path then shaped with
// no substitutions and no mark classes - text drawn, glyphs wrong - which is the same silent failure
// the DFLT fallback and the GDEF+8 offset each cost an afternoon on.
//
// The fixtures are real collections built the way a collection is built, from faces the repo already
// ships: the 'ttcf' header, then each face's own sfnt directory, with every table record's offset
// moved by that face's base, because in a TTC table offsets are absolute from the start of the file.
// No table byte is invented. Verified at authoring time with fontTools 4.65, which opens both
// collections and reports exactly the offsets asserted below:
//   one face,  Amiri kit face at 16:    GSUB 383824   GDEF 336552
//   two faces, marklig at 20:           GSUB  884    GDEF  740
//              Amiri kit face at 972:   GSUB 383824+956  GDEF 337508
// The two-face fixture is what pins the shaper: face 0 is a different font, so a shape path that read
// the directory of face 0 for face 1 would substitute with the wrong GSUB and leave the text unshaped.
// The plain-face numbers are asserted too, so a rebuilt face says "the face moved" instead of
// "find_table is broken".
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const KIT = 'examples/kit-demo-ar/amiri_subset.ttf';
const MARKLIG = 'tests/arabic_hb/marklig.ttf';

// 'ttcf' + version + face count + one 4-byte directory offset per face.
const align4 = n => n + ((4 - (n % 4)) % 4);

// Wrap real faces in a collection: header, then each face with its table offsets moved by its base.
function collection(faces) {
  const bases = [];
  let at = align4(12 + 4 * faces.length);
  for (const face of faces) { bases.push(at); at = align4(at + face.length); }
  const header = Buffer.alloc(bases[0]);
  header.write('ttcf', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt32BE(faces.length, 8);
  bases.forEach((b, i) => header.writeUInt32BE(b, 12 + 4 * i));
  const parts = [header];
  let written = header.length;
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const copy = Buffer.from(face);
    const n = face.readUInt16BE(4);
    for (let r = 0; r < n; r++) {
      const at8 = 12 + r * 16 + 8;
      copy.writeUInt32BE(face.readUInt32BE(at8) + bases[i], at8);
    }
    parts.push(copy);
    written += copy.length;
    const pad = bases[i + 1] === undefined ? 0 : bases[i + 1] - written;
    if (pad > 0) { parts.push(Buffer.alloc(pad)); written += pad; }
  }
  return { bytes: Buffer.concat(parts), bases };
}

const b64 = b => b.toString('base64');
const kit = readFileSync(join(root, KIT));
const marklig = readFileSync(join(root, MARKLIG));
const one = collection([kit]);
const two = collection([marklig, kit]);
// THE PAIR THAT ACTUALLY COLLIDED, in one file. These two faces are the same length and agree on
// numTables and searchRange - the two numbers the old identity key folded in - and their advances
// differ, so a key made of the length plus the first four directory bytes cannot tell them apart.
const ZA = readFileSync(join(root, 'tests/ligature_sentinel/nulcmap_zero_adv.ttf'));
const ZB = readFileSync(join(root, 'tests/ligature_sentinel/zero_adv.ttf'));
const zeros = collection([ZA, ZB]);
// The key the identity used to be: the file's length and the first four bytes of the face's
// directory. Written out here so the fixture proves it still reproduces the collision rather than
// assuming it, and so a face that stops reproducing it fails here instead of passing quietly.
const oldKey = (bytes, base) => `${bytes.length}:${bytes.subarray(base + 4, base + 8).toString('hex')}`;

// Codepoints, so this test needs no shaping module: lam+alef, which the kit face substitutes into one
// ligature glyph.
const LAM_ALEF = '0x0644, 0x0627';

const program = `import ttf;
import gsub;

fn load(s: string, i: int64) -> ttf::Font {
  match binary::base64_decode(s) {
    Ok(d) => { return ttf::parse_face(d, i); }
    Err(e) => { return ttf::empty_font(binary::zero(0)); }
  }
}
fn cps() -> Vec<int64> {
  var v: Vec<int64> = Vec::new(); v.push(0x0644); v.push(0x0627); return v;
}
fn ids(v: Vec<int64>) -> string {
  var s = "";
  var i: int64 = 0;
  while i < v.len() as int64 {
    if i > 0 { s = s + " "; }
    s = s + to_string(v[i as uint64]);
    i += 1;
  }
  return s;
}
fn unshaped(f: &ttf::Font) -> string {
  let c = cps();
  var v: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < c.len() as int64 { v.push(ttf::glyph_id(f, c[i as uint64])); i += 1; }
  return ids(v);
}
// Through the face's OWN directory: this is the call the shape path makes.
fn shaped(f: &ttf::Font) -> string {
  let gs = gsub::find_table_at(f.data, f.face, 1196643650);   // 'GSUB'
  let gd = gsub::find_table_at(f.data, f.face, 1195656518);   // 'GDEF'
  return ids(gsub::shape_arabic(f.data, gs, gd, f, cps(), gsub::lang_tag("ar")));
}
// Through the file's FIRST face: the call the old shape path made for every face.
fn shaped_face0(f: &ttf::Font) -> string {
  let gs = gsub::find_table(f.data, 1196643650);
  let gd = gsub::find_table(f.data, 1195656518);
  return ids(gsub::shape_arabic(f.data, gs, gd, f, cps(), gsub::lang_tag("ar")));
}
fn report(tag: string, f: &ttf::Font) {
  print("{tag} face {f.face} gsub {gsub::find_table(f.data, 1196643650)} gdef_field {f.gdef} gdef_own {gsub::find_table_at(f.data, f.face, 1195656518)}");
  print("{tag} shaped [{shaped(f)}] face0 [{shaped_face0(f)}] unshaped [{unshaped(f)}]");
  // The identity every per-face cache keys on: the length plus the whole table directory. Printed on
  // its own line so the assertions above keep matching the lines they were written against.
  print("ident {tag} {f.identity}");
}
fn main() {
  report("plain", &load("${b64(kit)}", 0));
  report("one", &load("${b64(one.bytes)}", 0));
  report("two0", &load("${b64(two.bytes)}", 0));
  report("two1", &load("${b64(two.bytes)}", 1));
  // The same bytes parsed twice: an identity is a cache KEY, so it has to be stable across parses or
  // every lookup would miss and the number would mean nothing.
  print("ident again1 {load("${b64(two.bytes)}", 1).identity}");
  print("ident zero0 {load("${b64(zeros.bytes)}", 0).identity}");
  print("ident zero1 {load("${b64(zeros.bytes)}", 1).identity}");
}`;

let rows;
function run() {
  if (rows) return rows;
  const d = mkdtempSync(join(tmpdir(), 'ruu-ttc-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['compiler/stdruu/joining_data.ruu', 'joining_data.ruu'],
      ['compiler/stdruu/paths.ruu', 'paths.ruu'],
      ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu']]) {
      copyFileSync(join(root, src), join(d, dst));
    }
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'ttc_tables', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, (r.stdout || '') + (r.stderr || ''));
    rows = r.stdout.trim().split('\n');
    return rows;
  } finally { rmSync(d, { recursive: true, force: true }); }
}
const line = (tag, which) => {
  const hits = run().filter(l => l.startsWith(tag + ' '));
  assert.equal(hits.length, 2, `expected two "${tag}" lines`);
  return hits[which];
};
const report = tag => line(tag, 0);
const ident = (tag) => {
  const hits = run().filter((l) => l.startsWith(`ident ${tag} `));
  assert.equal(hits.length, 1, `expected one "ident ${tag}" line`);
  return hits[0].slice(`ident ${tag} `.length);
};
const shapes = tag => line(tag, 1);
const between = (s, a, b) => s.slice(s.indexOf(a) + a.length, s.indexOf(b, s.indexOf(a)));

test('a plain face: find_table and the parser agree, on the face\'s own numbers', () => {
  assert.equal(report('plain'), 'plain face 0 gsub 383808 gdef_field 336536 gdef_own 336536');
});

test('one face in a collection: the directory is at the face offset, not at 0', () => {
  // This is the case that was 0 for both tags before the fix.
  assert.equal(report('one'), 'one face 16 gsub 383824 gdef_field 336552 gdef_own 336552');
});

test('two faces: each face reads its own directory, and face 0 reads face 0\'s', () => {
  // face 0 is marklig (GSUB at 20+864), face 1 is the kit face (GDEF at 972+336536). A lookup that
  // ignored the face would report 884 for face 1's GDEF as well, which is face 0's table.
  assert.equal(report('two0'), `two0 face ${two.bases[0]} gsub ${two.bases[0] + 864} gdef_field ${two.bases[0] + 720} gdef_own ${two.bases[0] + 720}`);
  assert.equal(report('two1'), `two1 face ${two.bases[1]} gsub ${two.bases[0] + 864} gdef_field ${two.bases[1] + 336536} gdef_own ${two.bases[1] + 336536}`);
});

test('the same text shapes identically in a collection as alone, on the face it was asked for', () => {
  // Parity between the two containers of ONE face. Before the fix the collection path found no GSUB
  // and no GDEF and emitted the unshaped glyphs: same text, different glyphs, no error.
  // Only the "shaped" segment: on the two-face fixture the face0 column is SUPPOSED to differ for
  // face 1, and comparing the whole line would quietly turn that difference into a failure here
  // instead of where it belongs.
  const plain = between(shapes('plain'), 'shaped [', ']');
  for (const tag of ['one', 'two1']) {
    assert.equal(between(shapes(tag), 'shaped [', ']'), plain,
      `${tag}: the collection must shape this face's text the way the face does alone`);
  }
});

test('the shape path follows the face it was given, not face 0 of the file', () => {
  // The bite for the threading: on the two-face fixture, shaping face 1 through face 0's directory
  // uses marklig's GSUB, which covers glyph ids this text does not have, and the ligature never forms.
  // So "own" differs from "face0" for face 1, and the difference is the whole claim.
  const own = between(shapes('two1'), 'shaped [', ']');
  const viaFace0 = between(shapes('two1'), 'face0 [', ']');
  assert.equal(own, between(shapes('plain'), 'shaped [', ']'));
  assert.notEqual(viaFace0, own, 'face 1 shaped through face 0\'s tables must not match face 1\'s own');
});

test('the fixture is live: shaping substitutes, it is not just the unshaped glyph ids', () => {
  // Without this, a shaper that did nothing at all would pass the parity tests above.
  for (const tag of ['plain', 'one', 'two1']) {
    const s = shapes(tag);
    assert.notEqual(between(s, 'shaped [', ']'), between(s, 'unshaped [', ']'), `${tag}: shaped nothing`);
  }
});

// THE OTHER HALF OF THE COLLECTION DEFECT, and it is the half find_table does not cover. ttf::face_identity
// is what every per-face cache keys on - the LTR width memo and the RTL layout memo in shape.ruu,
// shapedraw's glyph atlas, kittext's width cache, kitfont's face lookup. It used to fold in the file
// length and the FIRST FOUR BYTES of the sfnt directory, which are numTables and searchRange: two faces
// of one collection share those, so the second face measured in a process was answered with the first
// one's number and the answer depended on which face ran first. The key is now the length plus every
// table record's tag and checksum, and this case is the assertion that the collection's two faces get
// DIFFERENT keys - which is the same statement as "they cannot share a cache entry".
test('two faces of one collection get different identity keys, and one face keeps its own', () => {
  const a = ident('two0');
  const b = ident('two1');
  assert.notEqual(a, b, 'two faces of one collection shared an identity, so a per-face cache would answer the second with the first one\'s number');
  assert.equal(ident('again1'), b, 'the identity of the same bytes moved between two parses, so it is not a key');
  // The same face alone and inside a collection are different FILES, so they must not collide either:
  // a collection's table offsets are absolute, which changes what the directory records point at.
  assert.notEqual(ident('one'), ident('plain'), 'the same face alone and in a collection shared an identity');
});

// AND THE FIXTURE THAT WOULD HAVE FAILED BEFORE THE KEY CHANGED. The two faces above are a different
// number of tables apart, so the old key told them apart by accident. These two do not: same length,
// same numTables, same searchRange, different advances - which is the pair the width cache answered
// wrongly. The first assertion is on the OLD key computed from the bytes, so this case fails if the
// fixture ever stops being the shape that collided; the second is on the identity the compiler now
// reports, which must differ because it folds in every table record's tag and checksum.
test('a collection of the two colliding faces: the old key collides and the identity does not', () => {
  assert.equal(oldKey(zeros.bytes, zeros.bases[0]), oldKey(zeros.bytes, zeros.bases[1]),
    'this fixture no longer reproduces the collision: the two faces differ in length or in the first four directory bytes, so it cannot show what the identity key fixed');
  assert.notEqual(ident('zero0'), ident('zero1'),
    'the two colliding faces of one collection share an identity, so a per-face cache still answers the second with the first one\'s number');
});

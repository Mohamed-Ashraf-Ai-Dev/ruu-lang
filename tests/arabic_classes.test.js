import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Two substitution classes the shipped face cannot exercise.
//
// Amiri, the face the rest of this suite shapes with, contains neither a mark ligature under
// UseMarkFilteringSet nor any calt lookup, so a green run over the 360-string corpus says nothing
// about either. Each fixture below is a tiny face carrying exactly one lookup, built by
// tools/make_classes_fixture.py, and the expectations in tests/arabic_hb/classes_expected.txt are
// what HarfBuzz makes of the same face and the same string.
//
//   MARKLIG  rlig, type 4 ligature, LookupFlag 16 UseMarkFilteringSet with BOTH marks in the set - the
//            arrangement Scheherazade New's lookup 25 uses (its mark set holds uni064E and uni0651).
//            Beh + kasra + shadda must come out as beh + shadda_kasra: the marks are reordered to
//            shadda-then-kasra and then ligated. This case is red without the GDEF mark-set fix,
//            because a mark wrongly reported "not in the set" is skipped and the ligature never fires.
//   CALT     calt reaching a type 2 multiple substitution that appends a kashida glyph - the shape
//            of Scheherazade's lookup 97 under calt's context lookups. Beh + mark must gain the
//            kashida. This case covers that one nested path only: calt also reaches lookups that
//            lower marks and switch Urdu/Sindhi forms, and nothing here tests those.
//   NEST     a context whose first record inserts a glyph at its own target, then nests a context
//            whose first coverage is that inserted glyph - the shape of the Allah final heh chain in
//            Scheherazade (lookup 21 -> 19 -> 18). HarfBuzz applies the nested lookup AT the inserted
//            glyph; a shaper that shifts the second record's index by the insertion applies it one
//            slot later, the nested context does not match, and the substitution silently does not
//            happen.
//   DFLT     the same context-nesting-single rule as the first case, on a face whose ONLY script
//            record is DFLT. The spec makes DFLT the fallback for text in a script the font has no
//            record for, and HarfBuzz applies it; a shaper without the fallback leaves the text
//            unshaped and reports nothing. The face carries only DFLT on purpose: one with both DFLT
//            and arab would pass either way and prove nothing.
//
// ORDER: our shaper prints LOGICAL order and the expected file is stored in logical order (the
// generator reverses HarfBuzz's visual-order buffer). A pair that looks reversed is the same
// result, not a defect - that is why the order is stated in the assertion and not only here.
const root = new URL('..', import.meta.url).pathname;

function expected() {
  const lines = readFileSync(join(root, 'tests/arabic_hb/classes_expected.txt'), 'utf8').split('\n');
  const out = {};
  for (const l of lines) {
    if (!l || l.startsWith('#')) continue;
    const p = l.trim().split(/\s+/);
    out[p[0]] = p.slice(1).map(Number);
  }
  assert.deepEqual(Object.keys(out).sort(), ['CALT', 'DFLT', 'MARKLIG', 'NEST'], 'classes_expected.txt must carry one line per fixture');
  return out;
}

// The probe shapes the two strings on the two faces through gsub::shape_arabic - the same entry
// point the shaping path uses - and prints logical-order glyph ids.
const program = `import ttf;
import gsub;

fn load(name: string) -> ttf::Font {
  match fs::read_bytes(name) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn shape(f: &ttf::Font, cps: Vec<int64>) -> string {
  let gs = gsub::find_table(f.data, 1196643650);
  let gd = gsub::find_table(f.data, 1195656518);
  let g = gsub::shape_arabic(f.data, gs, gd, f, cps, gsub::lang_tag("ar"));
  var s = "";
  var i: uint64 = 0;
  while i < g.len() { s = s + " " + "{g[i]}"; i += 1; }
  return s;
}

fn main() {
  let m = load("classes_marklig.ttf");
  var b: Vec<int64> = Vec::new(); b.push(0x628); b.push(0x64E); b.push(0x651);
  print("MARKLIG" + shape(&m, b));
  let c = load("classes_calt.ttf");
  var k: Vec<int64> = Vec::new(); k.push(0x628); k.push(0x612);
  print("CALT" + shape(&c, k));
  let d = load("classes_dflt.ttf");
  var e: Vec<int64> = Vec::new(); e.push(0x644); e.push(0x647);
  print("DFLT" + shape(&d, e));
  let n = load("classes_nest.ttf");
  var o: Vec<int64> = Vec::new(); o.push(0x61); o.push(0x62);
  print("NEST" + shape(&n, o));
}
`;

let got;
function run() {
  if (got) return got;
  const d = mkdtempSync(join(tmpdir(), 'ruu-classes-'));
  try {
    for (const [src, dst] of [
      ['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['compiler/stdruu/joining_data.ruu', 'joining_data.ruu'],
      ['tests/arabic_hb/classes_marklig.ttf', 'classes_marklig.ttf'],
      ['tests/arabic_hb/classes_calt.ttf', 'classes_calt.ttf'],
      ['tests/arabic_hb/classes_dflt.ttf', 'classes_dflt.ttf'],
      ['tests/arabic_hb/classes_nest.ttf', 'classes_nest.ttf'],
    ]) copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'classes', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'],
      { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
    const out = {};
    for (const l of String(r.stdout).split('\n')) {
      const p = l.trim().split(/\s+/);
      if (['MARKLIG', 'CALT', 'DFLT', 'NEST'].includes(p[0])) out[p[0]] = p.slice(1).filter(Boolean).map(Number);
    }
    got = out;
    return got;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('rlig: a mark ligature under UseMarkFilteringSet (lookup 25 shape)', () => {
  const want = expected().MARKLIG;
  const have = run().MARKLIG;
  assert.ok(have, 'the probe printed no MARKLIG line');
  // logical order on both sides
  assert.deepEqual(have, want,
    `beh + kasra + shadda: HarfBuzz makes [${want.join(' ')}] (beh, shadda_kasra) in logical order; ` +
    `we make [${have.join(' ')}]. A mark reported as "not in the filtering set" is skipped, so the ` +
    `ligature never fires and both marks are left: 1 2 3.`);
});

test('calt: a type 2 multiple substitution that appends a kashida (lookup 97 shape)', () => {
  const want = expected().CALT;
  const have = run().CALT;
  assert.ok(have, 'the probe printed no CALT line');
  // logical order on both sides
  assert.deepEqual(have, want,
    `beh + U+0612: HarfBuzz makes [${want.join(' ')}] (beh, mark, kashida) in logical order; ` +
    `we make [${have.join(' ')}]. calt is not in the feature set our stage() applies, so the ` +
    `kashida never appears.`);
});

test('DFLT: a face that declares no arab script is still shaped', () => {
  const want = expected().DFLT;
  const have = run().DFLT;
  assert.ok(have, 'the probe printed no DFLT line');
  // logical order on both sides
  assert.deepEqual(have, want,
    `lam + heh on a DFLT-only face: HarfBuzz makes [${want.join(' ')}] (lam, heh_allah) in logical ` +
    `order; we make [${have.join(' ')}]. Without the DFLT fallback the script lookup finds nothing ` +
    `and the text comes out unshaped with no error.`);
});

test('NEST: a nested lookup after an insertion is applied at the inserted glyph', () => {
  const want = expected().NEST;
  const have = run().NEST;
  assert.ok(have, 'the probe printed no NEST line');
  // logical order on both sides
  assert.deepEqual(have, want,
    `a + b, with the first record inserting "ins" at its own target and the second nesting a context ` +
    `starting at that glyph: HarfBuzz makes [${want.join(' ')}] (a, ins, c) in logical order; we ` +
    `make [${have.join(' ')}]. Shifting the second record's index by the insertion lands one slot ` +
    `past the inserted glyph, the nested context cannot match, and b stays b: 1 3 2.`);
});

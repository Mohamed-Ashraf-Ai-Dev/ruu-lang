// Every shipped copy of the Arabic font is the SAME face, and the file the APK ships is shaped, not
// just present.
//
// Why this test exists: shape.ruu decides whether the Arabic tables apply by comparing the face's
// glyph count with AMIRI_GLYPHS. That makes the glyph count an identity check, so ONE stale copy of
// the font in the tree is not a cosmetic drift - it silently switches the tables off for whichever
// app ships it. That is exactly what happened while U+08A0-08FF was being added: the demo copy was
// regenerated (5387 glyphs) and the other three TTFs and four font_data.ruu copies were left at 5302,
// including engine/gpu/android/amiri_subset.ttf, the one the APK embeds. Fifteen of fifteen tests that
// touch that directory passed, because none of them shaped Arabic with it.
//
// Two things are checked, and they answer different questions:
//   1. the copies: all four TTFs byte-identical, all five font_data.ruu byte-identical, every decoded
//      font_data.ruu equal to the TTF itself, and every glyph count equal to AMIRI_GLYPHS read out of
//      shape.ruu (not repeated here, so the constant has one home);
//   2. the APK's own face: a program loads engine/gpu/android/amiri_subset.ttf from disk and shapes
//      Extended-A strings with stacking marks, and the result is compared with the committed HarfBuzz
//      reference for those same strings. A stale copy fails on glyph ids, which is the failure this
//      test is for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, copyFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const PX = 64;
const TOL_PX = 0.5;

// AMIRI_GLYPHS has one home: the constant the shaper compares against. Reading it here is what makes
// this test fail when someone regenerates the font and forgets the constant, or the other way round.
const shapeSrc = readFileSync(join(root, 'compiler/stdruu/shape.ruu'), 'utf8');
const m = /const AMIRI_GLYPHS: int64 = (\d+);/.exec(shapeSrc);
assert.ok(m, 'shape.ruu must declare AMIRI_GLYPHS');
const AMIRI_GLYPHS = Number(m[1]);

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === '.zig-cache' || e.name === 'zig-cache') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name === 'amiri_subset.ttf' || e.name === 'font_data.ruu') out.push(p);
  }
  return out;
}

// maxp numGlyphs, read from the sfnt table directory: no fontTools, no font library.
function numGlyphs(bytes) {
  const numTables = bytes.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (bytes.toString('latin1', rec, rec + 4) === 'maxp') return bytes.readUInt16BE(bytes.readUInt32BE(rec + 8) + 4);
  }
  return null;
}

// font_data.ruu holds the same TTF as base64 chunks in v.push("...") calls.
function fontDataBytes(src) {
  const chunks = [...src.matchAll(/v\.push\("([A-Za-z0-9+/=]+)"\);/g)].map((x) => x[1]);
  assert.ok(chunks.length > 0, 'font_data.ruu has no base64 chunks');
  return Buffer.from(chunks.join(''), 'base64');
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const copies = walk(root);
const ttfs = copies.filter((p) => p.endsWith('.ttf'));
const modules = copies.filter((p) => p.endsWith('font_data.ruu'));

test('every shipped amiri_subset.ttf is the same face, and it is the one AMIRI_GLYPHS names', () => {
  assert.ok(ttfs.length >= 4, `expected the font to ship in several places, found ${ttfs.length}`);
  const rows = ttfs.map((p) => {
    const b = readFileSync(p);
    return { path: relative(root, p), sha: sha(b), glyphs: numGlyphs(b), bytes: b.length };
  });
  const shas = new Set(rows.map((r) => r.sha));
  assert.equal(shas.size, 1, 'TTF copies differ:\n' + rows.map((r) => `  ${r.sha.slice(0, 12)} ${r.glyphs} glyphs ${r.path}`).join('\n'));
  const bad = rows.filter((r) => r.glyphs !== AMIRI_GLYPHS);
  assert.deepEqual(bad.map((r) => `${r.path}: ${r.glyphs} glyphs, AMIRI_GLYPHS says ${AMIRI_GLYPHS}`), [],
    'a stale copy takes the fallback path in shape.ruu: no table-keyed glyph ids, no Extended-A');
});

test('every font_data.ruu embeds that same face', () => {
  assert.ok(modules.length >= 5, `expected several font_data.ruu copies, found ${modules.length}`);
  const ttf = readFileSync(ttfs[0]);
  const rows = modules.map((p) => {
    const b = fontDataBytes(readFileSync(p, 'utf8'));
    return { path: relative(root, p), sha: sha(b), glyphs: numGlyphs(b), bytes: b.length };
  });
  assert.equal(new Set(rows.map((r) => r.sha)).size, 1,
    'font_data.ruu copies differ:\n' + rows.map((r) => `  ${r.sha.slice(0, 12)} ${r.glyphs} glyphs ${r.path}`).join('\n'));
  assert.deepEqual(rows.filter((r) => r.sha !== sha(ttf)).map((r) => r.path), [],
    'font_data.ruu does not embed the shipped amiri_subset.ttf');
});

// The APK's own file, by path, shaped. Not the demo copy: engine/gpu/android/amiri_subset.ttf is the
// one that ends up inside the APK, and until now nothing shaped Arabic with it.
const ANDROID = join(root, 'engine/gpu/android/amiri_subset.ttf');

// Three strings from the Extended-A corpus, by index, so the expected values are the committed
// HarfBuzz reference and not a second copy of the numbers: beh+U+08E4 (a mark that must stack),
// noon+U+08E4 (the same mark on a different base) and U+08D1 alone.
const PICKS = [0, 27, 64];
const corpus = readFileSync(join(root, 'examples/kit-demo-ar/extapos.ruu'), 'utf8');
const strings = [...corpus.matchAll(/v\.push\("((?:[^"\\]|\\.)*)"\);/g)].map((x) => x[1]);
const refTxt = readFileSync(join(root, 'tests/arabic_hb/exta_reference.txt'), 'utf8').split('\n');
const upem = Number(/upem (\d+)/.exec(refTxt[0])[1]);
const ref = new Map();
for (const l of refTxt) {
  if (!l.startsWith('A ')) continue;
  const p = l.split(' ');
  ref.set(Number(p[1]), p.slice(2).filter(Boolean).map((t) => t.split(':').map(Number)));
}

test('the APK\'s font shapes Extended-A marks where HarfBuzz puts them', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-fontcopies-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'], ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['compiler/stdruu/shape.ruu', 'shape.ruu'], ['compiler/stdruu/bidi.ruu', 'bidi.ruu'],
      ['compiler/stdruu/arabic_data.ruu', 'arabic_data.ruu'], ['compiler/stdruu/liga_data.ruu', 'liga_data.ruu']])
      copyFileSync(join(root, src), join(d, dst));
    const pushes = PICKS.map((i) => `  v.push(${JSON.stringify(strings[i])});`).join('\n');
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'font_copies', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), `import ttf;
import shape;

// The face the APK ships, read from its own path at run time: a stale file here fails on glyph ids.
fn strings() -> Vec<string> {
  var v: Vec<string> = Vec::new();
${pushes}
  return v;
}

fn main() {
  match fs::read_bytes(${JSON.stringify(ANDROID)}) {
    Ok(b) => {
      let f = ttf::parse(b);
      print("FONT " + to_string(f.num_glyphs) + " " + to_string(f.upe));
      let a = strings();
      var i: uint64 = 0;
      while i < a.len() {
        let lay = shape::layout_rtl(&f, a[i], 0, 0, ${PX});
        var line = "A " + to_string(i as int64);
        var k: uint64 = 0;
        while k < lay.len() {
          line = line + " " + to_string(lay[k]) + ":" + to_string(lay[k + 1]) + ":" + to_string(lay[k + 2]);
          k += 3;
        }
        print(line);
        i += 1;
      }
    }
    Err(e) => { print("ERR " + e.message); }
  }
}
`);
    // cwd is the repo root, not the temp dir: the program reads the font by its path and the runtime
    // roots the filesystem at the working directory, so the shipped file has to be inside it. The
    // modules it imports were copied into `d` beside prog.ruu, so nothing else depends on cwd.
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(d, 'prog.ruu')], { cwd: root, encoding: 'utf8', timeout: 300000 });
    assert.equal(r.status, 0, String(r.stderr));
    const out = String(r.stdout).split('\n');
    const fontLine = out.find((l) => l.startsWith('FONT '));
    assert.ok(fontLine, 'the program must report the face it read: ' + String(r.stdout));
    const [, glyphs, upe] = fontLine.split(' ');
    assert.equal(Number(glyphs), AMIRI_GLYPHS, `engine/gpu/android/amiri_subset.ttf has ${glyphs} glyphs, AMIRI_GLYPHS says ${AMIRI_GLYPHS}`);
    assert.equal(Number(upe), 1000);

    const ours = new Map();
    for (const l of out) {
      if (!l.startsWith('A ')) continue;
      const p = l.split(' ');
      const tri = p.slice(2).filter(Boolean).map((t) => t.split(':').map(Number));
      ours.set(Number(p[1]), tri.map(([g, x, y]) => [g, x * upem / (PX * 256), y * upem / (PX * 256)]));
    }
    assert.equal(ours.size, PICKS.length);
    for (let k = 0; k < PICKS.length; k++) {
      const o = ours.get(k), r = ref.get(PICKS[k]);
      assert.deepEqual(o.map((t) => t[0]), r.map((t) => t[0]),
        `string ${PICKS[k]} glyph ids: APK font [${o.map((t) => t[0]).join(' ')}] HarfBuzz [${r.map((t) => t[0]).join(' ')}]`);
      const x0 = o[0][1], rx0 = r[0][1];
      for (let i = 0; i < r.length; i++) {
        const dx = Math.abs((o[i][1] - x0) - (r[i][1] - rx0));
        const dy = Math.abs(o[i][2] - r[i][2]);
        assert.ok(dx <= TOL_PX * upem / PX && dy <= TOL_PX * upem / PX,
          `string ${PICKS[k]} glyph ${i}: dx ${dx.toFixed(1)} dy ${dy.toFixed(1)} font units vs HarfBuzz`);
      }
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

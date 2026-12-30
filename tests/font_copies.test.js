// One face, every copy: the shipped font_data.ruu modules and the .ttf files beside them are the
// same bytes, the base64 inside a module is the .ttf that sits next to it, and the Plex modules that
// are shipped beside the Arabic one are all the same bytes as each other.
//
// The four-prose-codepoints fix once landed in examples/kit-demo-ar only, so that example carried a
// 299,844 B font while engine/gpu/android, examples/kit-demo and examples/demo/kitweb carried
// 299,496 B. That is the defect that reads as "it works in the example and not in my app": the
// example draws the characters and the app draws boxes, and nothing in the tree notices. A font
// regeneration writes five copies of the base64 and four copies of the .ttf, so the copies are
// asserted equal here instead of assumed equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

const FONT_MODULES = [
  'examples/kit-demo-ar/font_data.ruu',
  'examples/kit-demo/font_data.ruu',
  'examples/demo/kitweb/font_data.ruu',
  'examples/android-arabic/font_data.ruu',
  'engine/gpu/android/font_data.ruu',
  // the fixture copy the kit tests load, so it cannot drift away from the shipped face either
  'tests/fonts/font_data.ruu',
  // the two apps that shipped their own copy and were not in this list: android-perf carried the
  // pre-Latin-1 face for a day while the guard compared the other six and passed, and apkraf is the
  // app whose APK is on his phone, so its face is the one that decides whether times and dot draw.
  'examples/android-perf/font_data.ruu',
  'examples/apkraf/font_data.ruu',
];

const TTF_COPIES = [
  'examples/kit-demo-ar/amiri_subset.ttf',
  'examples/kit-demo/amiri_subset.ttf',
  'examples/demo/kitweb/amiri_subset.ttf',
  'engine/gpu/android/amiri_subset.ttf',
  // apkraf carries only the module, no .ttf beside it
  'examples/android-perf/amiri_subset.ttf',
];

// The Latin face shipped beside the Arabic one, in every app that carries both. These were never
// compared to each other, so a regeneration that wrote one of them and not the rest would have
// shown up as a rendering difference between two apps and nothing else.
const PLEX_MODULES = [
  'engine/gpu/android/font_plex.ruu',
  'examples/android-perf/font_plex.ruu',
  'examples/apkraf/font_plex.ruu',
  'examples/demo/kitweb/font_plex.ruu',
  'examples/kit-demo-ar/font_plex.ruu',
  'examples/kit-demo/font_plex.ruu',
  'tests/fonts/font_plex.ruu',
];

const sha = (p) => createHash('sha256').update(readFileSync(root + p)).digest('hex');

test('font copies: every font_data.ruu is the same bytes', () => {
  const first = FONT_MODULES[0];
  const want = sha(first);
  for (const p of FONT_MODULES) {
    assert.equal(sha(p), want, `${p} is not ${first}: a font change must land in every copy, not one`);
  }
});

test('font copies: every shipped .ttf is the same bytes', () => {
  const first = TTF_COPIES[0];
  const want = sha(first);
  for (const p of TTF_COPIES) {
    assert.equal(sha(p), want, `${p} is not ${first}: a font change must land in every copy, not one`);
  }
});

test('font copies: the base64 in font_data.ruu is the .ttf beside it', () => {
  // Without this, all five modules could be stale together and still pass the two checks above: the
  // font a program actually parses is the base64, and the .ttf is what the generator and the audits
  // read, so the two have to be the same font.
  const src = readFileSync(root + FONT_MODULES[0], 'utf8');
  const b64 = [...src.matchAll(/v\.push\("([^"]*)"\);/g)].map((m) => m[1]).join('');
  assert.ok(b64.length > 1000, 'font_data.ruu must carry the base64 payload');
  const decoded = createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
  assert.equal(decoded, sha(TTF_COPIES[0]),
    'font_data.ruu decodes to a different font than the .ttf beside it: regenerate both');
});

test('font copies: every font_plex.ruu is the same bytes', () => {
  const first = PLEX_MODULES[0];
  const want = sha(first);
  for (const p of PLEX_MODULES) {
    assert.equal(sha(p), want, `${p} is not ${first}: the Latin face must be one face in every app`);
  }
});

// The copies being equal to each other is not the same as being the face the shaper was built for.
// shape.ruu identifies the face through liga_data (glyph count plus two cmap lookups) and turns the
// table-keyed glyph ids OFF on a mismatch, so a face that is uniform across every copy and still not
// the one the tables were built from silently takes the fallback path: no table-keyed ids, no
// Extended-A coverage, and every copy test above still green. So this reads the identity out of the
// module the tables ship in, and then shapes - by path, at run time - the copy an APK embeds.
const ligaSrc = readFileSync(root + 'compiler/stdruu/liga_data.ruu', 'utf8');
const gm = /pub fn font_glyphs\(\) -> int64 \{ return (\d+); \}/.exec(ligaSrc);
assert.ok(gm, 'liga_data.ruu must declare font_glyphs(), the face identity shape.ruu compares against');
const TABLE_GLYPHS = Number(gm[1]);

// Three strings from the Extended-A corpus, by index, so the expected values are the committed
// HarfBuzz reference and not a second copy of the numbers: beh+U+08E4 (a mark that must stack),
// noon+U+08E4 (the same mark on a different base) and U+08D1 alone.
const PICKS = [0, 27, 64];
const PX = 64;
const TOL_PX = 0.5;
const corpus = readFileSync(root + 'examples/kit-demo-ar/extapos.ruu', 'utf8');
const strings = [...corpus.matchAll(/v\.push\("((?:[^"\\]|\\.)*)"\);/g)].map((x) => x[1]);
const refTxt = readFileSync(root + 'tests/arabic_hb/exta_reference.txt', 'utf8').split('\n');
const upem = Number(/upem (\d+)/.exec(refTxt[0])[1]);
const ref = new Map();
for (const l of refTxt) {
  if (!l.startsWith('A ')) continue;
  const p = l.split(' ');
  ref.set(Number(p[1]), p.slice(2).filter(Boolean).map((t) => t.split(':').map(Number)));
}

test('the APK\'s own face is the one the tables were built from, and it shapes Extended-A marks where HarfBuzz puts them', () => {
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
  match fs::read_bytes(${JSON.stringify(root + 'engine/gpu/android/amiri_subset.ttf')}) {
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
    // roots the file system at the working directory. The modules it imports were copied beside
    // prog.ruu, so nothing else depends on cwd.
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(d, 'prog.ruu')],
      { cwd: root, encoding: 'utf8', timeout: 300000 });
    assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
    const out = String(r.stdout).split('\n');
    const fontLine = out.find((l) => l.startsWith('FONT '));
    assert.ok(fontLine, 'the program must report the face it read: ' + String(r.stdout));
    const [, glyphs, upe] = fontLine.split(' ');
    assert.equal(Number(glyphs), TABLE_GLYPHS,
      `engine/gpu/android/amiri_subset.ttf has ${glyphs} glyphs, the tables were built for ${TABLE_GLYPHS}: that app silently takes the fallback path`);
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
      const o = ours.get(k), r2 = ref.get(PICKS[k]);
      assert.deepEqual(o.map((t) => t[0]), r2.map((t) => t[0]),
        `string ${PICKS[k]} glyph ids: APK font [${o.map((t) => t[0]).join(' ')}] HarfBuzz [${r2.map((t) => t[0]).join(' ')}]`);
      const x0 = o[0][1], rx0 = r2[0][1];
      for (let i = 0; i < r2.length; i++) {
        const dx = Math.abs((o[i][1] - x0) - (r2[i][1] - rx0));
        const dy = Math.abs(o[i][2] - r2[i][2]);
        assert.ok(dx <= TOL_PX * upem / PX && dy <= TOL_PX * upem / PX,
          `string ${PICKS[k]} glyph ${i}: dx ${dx.toFixed(1)} dy ${dy.toFixed(1)} font units vs HarfBuzz`);
      }
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

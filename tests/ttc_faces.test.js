// A two-face collection whose faces share one GDEF table: the class cache builds once, not per face.
//
// gsub's class cache keys on the file's identity, the GDEF offset and the GDEF length. The payload is
// parsed from the classDef bytes at that offset, so the face index cannot change the answer. The
// collection in tests/fonts/ttc_two_faces.ruu is that case: two directories, one copy of every table,
// so both faces name the same GDEF offset and the same glyphs.
//
// It asserts at two levels, because they catch different regressions:
//   - through the shaper, with a line that has harakat: the first face builds the class table once and
//     the second face hits. This is the level that would catch the shaping path losing GDEF entirely,
//     which is what happened while gsub::find_table read the directory at a fixed offset 12 and a
//     collection's directory sits at the face offset.
//   - through gsub::gdef_class_with directly, so the assertion does not depend on the shaper reaching
//     the cache at all. This is the level that would catch the face index being added to the key.
//
// The collection is synthetic (tools/make_ttc_two_faces.py) because no real TTC was available in the
// tree, and the faces share a GDEF offset deliberately: two faces with different GDEF content would
// separate by offset, and the test would pass under both a coarse and a per-face key.
//
// One assertion is still to come: that the two faces' face_identity values differ, which makes the
// fixture a real two-face collection under the identity in the tree. On main's pre-fix identity they
// do not differ - it folds the file length and numTables/searchRange, identical in any two
// directories - so that line lands with the corrected identity rather than pretending here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/ttc_faces.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-ttc-faces-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function lines(out) {
  const got = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i <= 0) continue;
    const f = {};
    for (const part of line.slice(i + 1).split('|')) {
      const j = part.indexOf('=');
      if (j > 0) f[part.slice(0, j)] = part.slice(j + 1);
    }
    got[line.slice(0, i)] = f;
  }
  return got;
}
function run(backend) {
  const roots = ['--module-root=' + fonts, '--module-root=' + gpu];
  let r;
  if (backend === 'interp') {
    r = spawnSync(process.execPath, [ruu, 'run', src, ...roots], { encoding: 'utf8' });
  } else {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`, ...roots], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
    r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  }
  assert.equal(r.status, 0, `${backend} run: ${r.stdout}${r.stderr}`);
  return lines(r.stdout);
}

for (const backend of ['interp', 'js']) {
  test(`two faces sharing one GDEF build the class table once (${backend})`, { timeout: 900000 }, () => {
    const got = run(backend);
    for (const k of ['ttc', 'faces', 'cache', 'shaper']) assert.ok(got[k], `missing the ${k} line in ${backend}`);
    // A real collection with two faces, both naming the same GDEF table.
    assert.ok(Number(got.ttc.len) > 0, `${backend}: the collection loaded`);
    assert.equal(got.faces.glyphs0, got.faces.glyphs1, `${backend}: the faces have the same glyph count`);
    assert.notEqual(got.faces.gdef0, '0', `${backend}: the collection has a GDEF table`);
    assert.equal(got.faces.gdef0, got.faces.gdef1, `${backend}: both faces name the same GDEF offset`);
    assert.notEqual(got.faces.face0, got.faces.face1, `${backend}: and they are different directories`);
    // The cache, asked directly: one build across the two faces, same class for the same glyph.
    assert.equal(got.cache.builds_first, '1', `${backend}: the first face builds the class table`);
    assert.equal(got.cache.builds_second, '0', `${backend}: the second face hits it`);
    assert.equal(got.cache.class0, got.cache.class1, `${backend}: and the two faces agree on the class`);
    // The shaper, with marks: the same shape, and this is the level that would catch GDEF being lost.
    assert.ok(Number(got.shaper.glyphs0) >= 10, `${backend}: the marked line shapes ${got.shaper.glyphs0} glyphs`);
    assert.equal(got.shaper.glyphs0, got.shaper.glyphs1, `${backend}: both faces shape it to the same glyph count`);
    assert.equal(got.shaper.builds0, '1', `${backend}: the shaper builds the class table on the first face`);
    assert.equal(got.shaper.builds1, '0', `${backend}: and hits it on the second`);
  });
}

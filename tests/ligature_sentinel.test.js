import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// A label must lay out one glyph per character, and the font must not be able to change that.
//
// shape::ltr_glyphs probes for a ligature by asking the font for a ligature codepoint, and it used
// 0 to mean "this is not a ligature". 0 is also U+0000, so on any font that maps U+0000 the answer
// came back as a glyph id, the probe accepted it, and two or three characters were swallowed per
// match. Every face in the tree answers 0 for U+0000, which is why no suite saw it; the phone's
// chain is Roboto plus the Noto family, and Noto maps it. On a device a physlab label read
// "PHYSLAB" and drew "B" - the last glyph of the run - while the kitface line said ok=true.
//
// tests/ligature_sentinel/nulcmap.ttf is built by tools/make_nulcmap_fixture.py to answer the way
// Noto does: U+0000 maps to a glyph, the letters map to their own glyphs, every glyph carries the
// same advance, and none has an outline. So the numbers below are exact: seven characters must be
// seven glyphs, and the width must be more than three times one glyph's.
const RUU = join(process.cwd(), 'bin', 'ruu.js');

test('a label lays out one glyph per character, on a font that maps U+0000', () => {
  const r = spawnSync(process.execPath, [RUU, 'run', 'tests/ligature_sentinel/main.ruu',
    '--cap=env', '--module-root=compiler/stdruu'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = {};
  for (const line of r.stdout.trim().split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  assert.equal(out.font_ok, 'true', 'the fixture font parses: ' + r.stdout);
  // The fixture is only evidence if it really is the class that exposed the bug.
  assert.notEqual(out.glyph_id_u0000, '0',
    'the fixture font maps U+0000 to a glyph; a font that answers 0 here cannot see this bug');
  assert.equal(Number(out.glyphs), 7,
    'PHYSLAB is seven characters, so it lays out seven glyphs, not ' + out.glyphs);
  assert.ok(Number(out.width_fp) > 3 * Number(out.one_glyph_fp),
    'a seven-character label must be wider than three glyphs: width ' + out.width_fp +
    ' against one glyph ' + out.one_glyph_fp);
});

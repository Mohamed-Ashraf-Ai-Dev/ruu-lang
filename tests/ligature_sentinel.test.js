import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// A label must lay out one glyph per character, and a multi-character string must be wider than one
// glyph - the font must not be able to change either.
//
// shape::ltr_glyphs probes for a ligature by asking the font for a ligature codepoint, and it used
// 0 to mean "this is not a ligature". 0 is also U+0000, so on any font that maps U+0000 the answer
// came back as a glyph id, the probe accepted it, and two or three characters were swallowed per
// match. Every face in the tree answers 0 for U+0000, which is why no suite saw it; the phone's
// chain is Roboto plus the Noto family, and Noto maps it. On a device a physlab label read
// "PHYSLAB" and drew "B" - the last glyph of the run - while the kitface line said ok=true.
//
// THE WIDTH GUARD. `ok=true` (the face resolved) was the check that let this through, so the guard
// is not "the face loaded" but "the laid-out width is bigger than a glyph". The done condition names
// two shapes that must fail: a width of ZERO, and a width equal to ONE glyph's advance. Both are
// checked below on real faces, and both are checked against the numbers this defect actually
// produced rather than against a number chosen to fit.
//
// The guard is applied to "PHYSLAB", which carries no ligature in any face here, so fewer glyphs
// than characters is always a defect. On a face where a real ligature exists the expected glyph
// count would be the ligature's, not the character count; the width clause is what survives that.
//
// Each face runs in its own process on purpose: shape::measure_ltr memoises a width under
// ttf::face_identity, which keys on byte length plus four header bytes, so two same-length faces
// measured in one process answer with each other's widths. That is its own defect and it is not this
// test's subject; a row here must be about the face it names.
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// THE GUARD, in one place, so both named shapes can be handed to it as numbers. null means it passes.
function widthGuard(r) {
  if (r.chars < 2) return `a ${r.chars}-character string has nothing to collapse into`;
  if (r.glyphs !== r.chars) return `${r.chars} characters laid out ${r.glyphs} glyph(s)`;
  if (r.width_fp === 0) return 'the laid-out width is ZERO, so every glyph shares one pen position';
  if (!(r.width_fp > r.one_fp)) {
    return `the laid-out width ${r.width_fp} is not greater than one glyph's advance ${r.one_fp}`;
  }
  return null;
}

function face(tag) {
  const r = spawnSync(process.execPath, [RUU, 'run', 'tests/ligature_sentinel/main.ruu',
    '--cap=env', '--module-root=compiler/stdruu'],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LIG_FACE: tag } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const line = r.stdout.split('\n').find((l) => l.startsWith(`face ${tag} `));
  assert.ok(line, `the probe printed a row for ${tag}: ${r.stdout}`);
  const row = { tag };
  for (const kv of line.trim().split(' ').slice(2)) {
    const [k, v] = kv.split('=');
    row[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
  }
  return row;
}

test('every fixture is the class it claims to be', () => {
  // The fixtures are only evidence if they really are the class that exposed the bug.
  for (const tag of ['nulcmap', 'nulcmap_zero_adv', 'one_adv', 'zero_adv']) {
    const r = face(tag);
    assert.equal(r.ok, true, `${tag}: the fixture font parses`);
    assert.notEqual(r.u0000, 0,
      `${tag}: the fixture maps U+0000 to a glyph; a font that answers 0 there cannot see this bug`);
    assert.equal(r.chars, 7, `${tag}: PHYSLAB is seven characters`);
  }
  // And the face the suite already had answers 0 for U+0000, which is why the bug was invisible.
  const amiri = face('amiri');
  assert.equal(amiri.u0000, 0, 'the Amiri subset answers 0 for U+0000');
});

test('a label on a face that maps U+0000 lays out one glyph per character and passes the width guard', () => {
  for (const tag of ['nulcmap', 'nulcmap_zero_adv', 'amiri']) {
    const r = face(tag);
    assert.equal(r.glyphs, 7, `${tag}: PHYSLAB is seven characters, so it lays out seven glyphs, not ${r.glyphs}`);
    assert.ok(r.width_fp > r.one_fp,
      `${tag}: a seven-character label must be wider than one glyph: width ${r.width_fp} against one glyph ${r.one_fp}`);
    assert.equal(widthGuard(r), null, `${tag}: the guard passes on a correct layout: ${JSON.stringify(r)}`);
  }
});

test('the guard rejects both width shapes the done condition names, on a real face', () => {
  // Width equal to one glyph's advance with the character count still right: only the width clause
  // can catch this one, which is why it is here rather than the collapsing face.
  const oneAdv = face('one_adv');
  assert.equal(oneAdv.glyphs, oneAdv.chars, 'one_adv lays out the right number of glyphs');
  assert.equal(oneAdv.width_fp, oneAdv.one_fp, `one_adv is exactly one glyph wide: ${JSON.stringify(oneAdv)}`);
  const v1 = widthGuard(oneAdv);
  assert.ok(v1 && /not greater than one glyph/.test(v1), `the width clause fires on ${JSON.stringify(oneAdv)}: ${v1}`);

  // Width zero: every character on the same pen position, with the glyph count right.
  const zeroAdv = face('zero_adv');
  assert.equal(zeroAdv.glyphs, zeroAdv.chars, 'zero_adv lays out the right number of glyphs');
  assert.equal(zeroAdv.width_fp, 0, `zero_adv is zero wide: ${JSON.stringify(zeroAdv)}`);
  const v0 = widthGuard(zeroAdv);
  assert.ok(v0 && /ZERO/.test(v0), `the zero clause fires on ${JSON.stringify(zeroAdv)}: ${v0}`);
});

test('the guard rejects the numbers the defect itself produced', () => {
  // Measured on the tree before this fix, 0746e04, same probe, same fixtures, one process per face:
  //   nulcmap           chars=7 glyphs=3 width_fp=9984 one_fp=3328
  //   nulcmap_zero_adv  chars=7 glyphs=3 width_fp=3328 one_fp=3328
  //   amiri             chars=7 glyphs=7 width_fp=27022 one_fp=3561   (unaffected: answers 0 for U+0000)
  // The second row is the device symptom as a number: seven characters, one glyph's worth of width.
  const collapsed = { chars: 7, glyphs: 3, width_fp: 9984, one_fp: 3328 };
  const oneGlyphWide = { chars: 7, glyphs: 3, width_fp: 3328, one_fp: 3328 };
  assert.match(widthGuard(collapsed) || '', /laid out 3 glyph/, 'the collapsed run is rejected for its glyph count');
  assert.match(widthGuard(oneGlyphWide) || '', /laid out 3 glyph|not greater than one glyph/,
    'the run that came out one glyph wide is rejected');
  // Even with the glyph count taken as correct, the width alone still rejects it.
  assert.match(widthGuard({ ...oneGlyphWide, glyphs: 7 }) || '', /not greater than one glyph/,
    'a seven-glyph layout that is one glyph wide is still rejected');
});

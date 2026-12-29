import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

// A laid-out string must not measure zero, must not measure exactly one glyph, and on a font whose
// glyphs all carry the same advance it must measure exactly one advance per character.
//
// This is the instrument for the defect's SIGNATURE, not its cause. On a device a physlab label read
// "PHYSLAB" and drew "B", and the width of the run came back equal to one glyph's - 3,994 against
// 3,994 on NotoKufiArabic. tests/ligature_sentinel.test.js is the instrument for the cause: it
// asserts one glyph per character on a font that maps U+0000. A shaper change that returns one
// position for everything, or a layout that comes back empty, can keep a glyph count honest and
// still draw a single letter, and this is what notices.
//
// Two faces: the synthetic one built to answer the way Noto does, and a real subset that ships in
// the tree, so the check is not only a statement about a fixture.
const RUU = join(process.cwd(), 'bin', 'ruu.js');

function run() {
  const r = spawnSync(process.execPath, [RUU, 'run', 'tests/layout_width/main.ruu',
    '--cap=env', '--module-root=compiler/stdruu'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = {};
  for (const line of r.stdout.trim().split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  return { out, stdout: r.stdout };
}

test('a laid-out label measures one advance per character, not one glyph', () => {
  const { out, stdout } = run();
  for (const tag of ['nul', 'real']) {
    assert.notEqual(out[`${tag}_read_failed`], '1', `${tag}: the font could not be read: ${stdout}`);
    assert.equal(out[`${tag}_font_ok`], 'true', `${tag}: the font parses: ${stdout}`);
    const chars = Number(out[`${tag}_chars`]);
    const glyphs = Number(out[`${tag}_glyphs`]);
    const width = Number(out[`${tag}_width_fp`]);
    const one = Number(out[`${tag}_one_glyph_fp`]);
    assert.ok(chars >= 7, `${tag}: the probe string has ${chars} characters`);
    assert.notEqual(width, 0, `${tag}: a laid-out label measured zero width`);
    assert.notEqual(width, one,
      `${tag}: the whole label measured exactly one glyph (${width} against ${one}), which is the ` +
      'shape the device drew: every character at one pen position');
    assert.equal(glyphs, chars,
      `${tag}: ${chars} characters laid out ${glyphs} glyphs; a run that swallows characters is ` +
      'the defect this check exists for');
  }
  // Every glyph in the synthetic face carries the same advance by construction, so the identity is
  // exact: seven characters measure seven advances. Under the defect this read 3 x 3328 = 9984
  // against 7 x 3328 = 23296, because three-character runs had collapsed into one glyph each.
  const nulChars = Number(out.nul_chars);
  const nulWidth = Number(out.nul_width_fp);
  const nulOne = Number(out.nul_one_glyph_fp);
  assert.equal(nulWidth, nulChars * nulOne,
    `a ${nulChars}-character label on the uniform-advance face must measure ${nulChars} advances ` +
    `(${nulChars} x ${nulOne} = ${nulChars * nulOne}), and measured ${nulWidth}`);
});

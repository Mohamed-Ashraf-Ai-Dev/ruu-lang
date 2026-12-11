import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// arabictest.ruu shapes every string in the parity corpus, prints one line of glyph ids and
// positions per string, and ends with "CORPUS <n> strings shaped". That last line is the only
// way the program can say something is wrong: Ruu has no exit code to fail with, so a corpus
// that does not match the array it was built from would otherwise be a quietly different
// capture. This test is what turns it into a failure.
//
// Two things are checked, and they are different questions:
//   - the count against corpus_data.ruu itself, so it cannot drift with the baseline;
//   - the shaped lines against a pinned sha, so a change to shaping shows up here instead of in
//     a commit message. The baseline is the shaped lines with the count line stripped.
// Moved on Dec 8 when the font gained the Latin-1 Supplement and General Punctuation: glyph ids shift
// with any coverage change, so the lines shift with them. The layout was re-judged against HarfBuzz
// first, at 12, 16, 24 and 64 px, 0 of 1821 positions differ (tools/arabic_hb_px.py), and the
// reference was regenerated from HarfBuzz for the new font before the baseline moved.
// WHICH FACE THIS IS PINNED TO: the face inside examples/kit-demo-ar/font_data.ruu, sha256
// 33df3455e8d1a3b75709715956b8a4d2c2079d0afe35a07e34faf589a9d76d88 - that is the face arabictest
// loads, and it is NOT examples/kit-demo-ar/amiri_subset.ttf, which is a different face with a
// different glyph id space. WHICH REFERENCE VERIFIED IT: tests/arabic_hb/hb_reference_kitface.txt,
// generated from that same face by tools/gen_arabic_hb_ref.py (face path pointed at font_data.ruu's
// face, everything else untouched). Our output agrees with it on 360 of 360 strings for glyph ids.
// POSITIONS DO NOT ALL AGREE YET, and this digest is the shaping path (arabictest), so it is not
// what that disagreement is about: on this face tests/arabic_hb.test.js reds one string of 360,
// index 42, because the DRAW path emits one glyph per character there while the shaping path forms
// the ligatures. The commit after this one makes the draw path use the font's GSUB, which closes it.
// The digest was moved to the current output on 9 Dec only after that agreement, never on trust: it
// had been pinned to output from before the nested-context, GDEF mark-set and calt fixes, so it was
// red on the integration tree itself, before any of those commits.
const GOLDEN_SHA256 = '570902a7183af8b3824b6901783aaeaaa91f8c447784df7c033e20c2a14eec6b';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const app = join(root, 'examples', 'kit-demo-ar', 'arabictest.ruu');
const corpus = join(root, 'examples', 'kit-demo-ar', 'corpus_data.ruu');

function corpusSize() {
  const src = readFileSync(corpus, 'utf8');
  return (src.match(/\bv\.push\(/g) ?? []).length;
}

test('arabictest shapes the whole corpus and reports its size', () => {
  const want = corpusSize();
  assert.ok(want > 0, 'corpus_data.ruu has no v.push calls');
  const r = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'run', app], { encoding: 'utf8', cwd: root, timeout: 600000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const last = lines[lines.length - 1] ?? '';
  const m = /^CORPUS (\d+) strings shaped$/.exec(last);
  assert.ok(m, `arabictest's last line must report the corpus size, got: ${JSON.stringify(last)}`);
  assert.equal(Number(m[1]), want, `arabictest shaped ${m[1]} strings but corpus_data.ruu has ${want}`);
  const shaped = lines.slice(0, -1);
  assert.equal(shaped.length, want, 'one line of glyph ids per corpus string');
  const sha = createHash('sha256').update(shaped.join('\n') + '\n').digest('hex');
  assert.equal(sha, GOLDEN_SHA256, 'the shaped output changed: re-run it and compare against the HarfBuzz reference before moving the baseline');
});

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
// The pinned output of the whole corpus. It moves only together with corpus_data.ruu and
// hb_reference_64px.txt, and only after the new string has been checked against HarfBuzz by
// tests/shape_corpus.test.js on all three backends.
// 361 strings: the first 360 lines hash to the previous value 091553e6...c111 unchanged, so the
// 361st string was APPENDED and nothing else moved.
//
// MOVED AT THE MERGE, WITH ITS REASON: this branch ships the full Arabic face (33df3455, 5,681
// glyphs) where main ships the subset (7ed3a068), so the shaped output is a different corpus of
// glyph ids and the digest is different. It was not moved on trust: tests/arabic_hb/hb_reference_64px.txt
// was REGENERATED at the merge from the merged tree's own face and corpus with tools/gen_arabic_hb_ref.py
// (font-sha256 33df3455, corpus-sha256 107e84f1, 361 strings), and tests/arabic_hb.test.js then reported
// "0 of 361 strings differ, 0 glyph positions outside 0.5 px" against it. The baseline moves only after
// that agreement, which is the rule this file has always stated.
const GOLDEN_SHA256 = '380e2e344b151ca3e2f893f8c120dd3f1001505aea661b3fa11b6c8631cd5042';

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

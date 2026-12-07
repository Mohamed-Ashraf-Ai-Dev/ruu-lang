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
// The baseline moved with the full-Arabic font: the shipped subset is now the --font-full build,
// whose glyph ids follow the full Amiri order, so every shaped line carries different gids for the
// same shapes. Verified against HarfBuzz before the move: tests/arabic_hb/hb_reference_64px.txt was
// regenerated from the same font (0 of 360 strings differ in glyph ids or positions) and
// tests/shape_corpus.test.js matches HarfBuzz on js, wasm and llvm for all 360 strings.
const GOLDEN_SHA256 = '87bb9a596117601e9f0e3c228fefc9a5a6ade208b7373eb458586af5c6933a8b';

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

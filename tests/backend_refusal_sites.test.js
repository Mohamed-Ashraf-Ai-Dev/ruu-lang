import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// docs/COMPILER.md states how many refusal sites each backend has: "`js.js` has 33 refusal sites,
// `llvm.js` 213 ... and `wasm.js` 6". A refusal site is one occurrence of UnsupportedByBackend in
// the backend module, the throw that becomes a located E-BACKEND diagnostic. The three numbers had
// drifted (26/231/6 in the page against 33/213/6 in the tree) because nothing compared them, so this
// test does: the sentence and the files move together or this goes red.
//
// The numbers are read from the ONE paragraph that talks about refusal sites, not from the first
// place a filename appears with a digit near it. A page that mentions llvm.js and a number in some
// other sentence must not be able to satisfy this test: an instrument that answers about the wrong
// object is worse than no instrument, and it fails silently when the wrong number happens to match.
const doc = readFileSync(join(process.cwd(), 'docs', 'COMPILER.md'), 'utf8');

const paragraphs = doc.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim());
const paragraph = paragraphs.find((p) => p.includes('refusal sites')) ?? null;

test('docs/COMPILER.md has a paragraph that states the refusal sites', () => {
  assert.ok(paragraph, 'no paragraph in docs/COMPILER.md mentions refusal sites any more; this test cannot read the counts it pins');
  for (const file of ['js.js', 'llvm.js', 'wasm.js']) {
    assert.ok(paragraph.includes(file), `the refusal-sites paragraph does not name ${file}; the sentence moved or was rewritten`);
  }
});

for (const file of ['js.js', 'llvm.js', 'wasm.js']) {
  test(`docs/COMPILER.md states the refusal sites ${file} has`, () => {
    assert.ok(paragraph, 'the refusal-sites paragraph is missing');
    const f = file.replace('.', '\\.');
    const m = new RegExp('`' + f + '`\\s+has\\s+(\\d+)\\s+refusal').exec(paragraph)
      || new RegExp('`' + f + '`\\s+(\\d+)').exec(paragraph);
    assert.ok(m, `the refusal-sites paragraph does not give a count for ${file}`);
    const want = Number(m[1]);
    const src = readFileSync(join(process.cwd(), 'compiler', 'backend', file), 'utf8');
    const got = src.split('\n').filter((l) => l.includes('UnsupportedByBackend')).length;
    assert.equal(got, want, `${file} holds ${got} UnsupportedByBackend lines; docs/COMPILER.md says ${want}`);
  });
}

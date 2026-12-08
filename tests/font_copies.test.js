// One font, five copies: the shipped font_data.ruu modules and the .ttf files beside them are the
// same bytes, and the base64 inside a module is the .ttf that sits next to it.
//
// The four-prose-codepoints fix once landed in examples/kit-demo-ar only, so that example carried a
// 299,844 B font while engine/gpu/android, examples/kit-demo and examples/demo/kitweb carried
// 299,496 B. That is the defect that reads as "it works in the example and not in my app": the
// example draws the characters and the app draws boxes, and nothing in the tree notices. A font
// regeneration writes five copies of the base64 and four copies of the .ttf, so the copies are
// asserted equal here instead of assumed equal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname;

const FONT_MODULES = [
  'examples/kit-demo-ar/font_data.ruu',
  'examples/kit-demo/font_data.ruu',
  'examples/demo/kitweb/font_data.ruu',
  'examples/android-arabic/font_data.ruu',
  'engine/gpu/android/font_data.ruu',
  // the fixture copy the kit tests load, so it cannot drift away from the shipped face either
  'tests/fonts/font_data.ruu',
];

const TTF_COPIES = [
  'examples/kit-demo-ar/amiri_subset.ttf',
  'examples/kit-demo/amiri_subset.ttf',
  'examples/demo/kitweb/amiri_subset.ttf',
  'engine/gpu/android/amiri_subset.ttf',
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

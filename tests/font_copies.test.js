// One face, every copy - and the list of copies is DERIVED FROM THE TREE, not written here.
//
// The four-prose-codepoints fix once landed in examples/kit-demo-ar only, so that example carried a
// 299,844 B font while engine/gpu/android, examples/kit-demo and examples/demo/kitweb carried
// 299,496 B. That is the defect that reads as "it works in the example and not in my app".
//
// This file used to carry three hand-written arrays: eight font_data.ruu paths, five .ttf paths and
// seven font_plex.ruu paths. A hand-written list of copies is a list that will be wrong, and this one
// demonstrably was: its own header records that android-perf carried the pre-Latin-1 face for a day
// while the guard compared the other six and passed, and the fix was to add two more names. The same
// class of hole was open again in this tree - font_coverage.ruu ships twice and was in none of the
// three arrays - so the lists are gone.
//
// WHAT REPLACES THEM: the tree is walked, every font file is grouped by BASENAME, and every group
// with more than one member must be one file byte for byte. A copy added anywhere - a new app, a new
// fixture, a second module root - is compared by existing, which is the property the hand lists
// could not have. The only thing this cannot see is a copy renamed away from its basename, and that
// is what the semantic test below is for: the base64 in a font module must decode to the .ttf that
// sits beside it, because the font a program parses is the base64 and the font the audits read is
// the .ttf.
//
// The exception set is deliberately empty and deliberately named: if a file ever has two legitimate
// variants it goes in DIFFERENT_BY_DESIGN with the reason beside it, so a future reader sees the
// decision rather than a gap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('..', import.meta.url)));

const FONT_FILE = /\.(ttf|otf|ttc)$/i;
const FONT_MODULE = /^font_[a-z0-9_]+\.ruu$/;

// A basename that legitimately holds different files in different places. Empty today: nothing in
// this tree is two different faces under one name, and if that changes the reason goes here.
const DIFFERENT_BY_DESIGN = new Map();

const SKIP_DIR = new Set(['.git', 'node_modules', 'out', 'build', 'zig-cache', '.zig-cache']);

function fontFiles() {
  const found = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIR.has(name)) continue;
      const p = join(dir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { walk(p); continue; }
      if (!FONT_FILE.test(name) && !FONT_MODULE.test(name)) continue;
      found.push(relative(root, p));
    }
  })(root);
  return found.sort();
}

const sha = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');

function groups() {
  const by = new Map();
  for (const p of fontFiles()) {
    const b = basename(p);
    if (DIFFERENT_BY_DESIGN.has(b)) continue;
    if (!by.has(b)) by.set(b, []);
    by.get(b).push(p);
  }
  return by;
}

test('every copy of a font file in the tree is the same bytes, found by walking rather than listed', () => {
  const by = groups();
  const multi = [...by].filter(([, paths]) => paths.length > 1);
  assert.ok(multi.length >= 3, `the walk found only ${multi.length} font files with more than one copy, so it is not looking where the copies are`);

  const failures = [];
  for (const [name, paths] of multi) {
    const want = sha(paths[0]);
    for (const p of paths.slice(1)) {
      if (sha(p) !== want) failures.push(`${p} is not ${paths[0]}: a font change must land in every copy, not one`);
    }
  }
  assert.deepEqual(failures, [], `font copies disagree:\n${failures.join('\n')}`);
});

test('the walk reaches the copies this repository actually ships', () => {
  // A walk that returns nothing passes the test above. These three names are the ones a shipped app
  // carries, so their absence means the walk is broken or a shipped face has gone missing.
  const by = groups();
  for (const name of ['font_data.ruu', 'font_plex.ruu', 'amiri_subset.ttf']) {
    assert.ok(by.has(name), `the walk did not find any ${name}, so it is not looking at the shipped faces`);
    assert.ok(by.get(name).length > 1, `${name} is shipped in more than one place but the walk found one`);
  }
});

test('font copies: the base64 in a font module is the .ttf beside it', () => {
  // Without this, every module could be stale together and still pass the equality above: the font a
  // program actually parses is the base64, and the .ttf is what the generator and the audits read.
  const pairs = [
    ['examples/kit-demo-ar/font_data.ruu', 'examples/kit-demo-ar/amiri_subset.ttf'],
    ['engine/gpu/android/font_data.ruu', 'engine/gpu/android/amiri_subset.ttf'],
  ];
  for (const [mod, ttf] of pairs) {
    const src = readFileSync(join(root, mod), 'utf8');
    const b64 = [...src.matchAll(/v\.push\("([^"]*)"\);/g)].map((m) => m[1]).join('');
    assert.ok(b64.length > 1000, `${mod} must carry the base64 payload`);
    const decoded = createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
    assert.equal(decoded, sha(ttf),
      `${mod} decodes to a different font than ${ttf}: regenerate both`);
  }
});

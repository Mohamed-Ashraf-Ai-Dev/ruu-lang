// The shipped face must carry every printable code point of ASCII, Latin-1 and General Punctuation.
//
// The assertion is .notdef, not a count: the fixture walks font_coverage::required(), asks the font
// for each code point's glyph, and names in hex every one that came back 0. A zero is only allowed
// when it is in font_coverage::unavailable() - the code points the source face has no glyph for at
// all - and the run also fails if one of those gains a glyph, because then the list is stale.
// U+00D7 and U+00B7 are asserted by name: they sit in the app's own footer line, between the screen
// size and between the clock fields, and both drew as .notdef boxes before this coverage existed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/coverage.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-coverage-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function check(out) {
  assert.doesNotMatch(out, /LOST U\+/, out.slice(-900));
  assert.doesNotMatch(out, /GAINED U\+/, out.slice(-900));
  // The two characters in the footer line, by name, with a glyph rather than .notdef.
  assert.match(out, /U\+00D7 gid [1-9]\d* U\+00B7 gid [1-9]\d*/, out.slice(-900));
  // And the same two through the shaper, where a .notdef is what a user would actually see.
  assert.match(out, /shaped line glyphs \d+ notdef 0/, out.slice(-900));
  assert.equal(out.trim().split('\n').pop(), 'ALL PASS', out.slice(-900));
}

test('coverage: every required code point has a glyph, on the interpreter', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${fonts}`, `--module-root=${gpu}`],
    { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  check(String(r.stdout));
});

test('coverage: js backend agrees', () => {
  const out = join(dir, 'js');
  const b = spawnSync('node', [ruu, 'build', src, '--backend=js', `--out=${out}`,
    `--module-root=${fonts}`, `--module-root=${gpu}`], { encoding: 'utf8', timeout: 180000 });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync('node', [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  check(String(r.stdout));
});

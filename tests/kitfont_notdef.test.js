// The paragraph that shipped with two boxes in it must draw clean.
//
// "السلام عليكم، عدد السكان 100٬000 نسمة و 45٪ منهم تحت 20 سنة. انتهى." laid out as 67 glyphs with
// exactly two of them glyph 0 before the subset carried U+066C and U+066A. The count comes from the
// glyphs the layout returns, so a font that loses either glyph fails by name rather than by eye.
// The other two codepoints the same change carries - U+066B decimal separator and U+06D4 Arabic
// full stop - are asserted beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('../examples/kit-demo-ar/notdefpara.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-notdef-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('notdef: a real paragraph draws with no .notdef, on the interpreter', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout;
  assert.equal(out.trim().split('\n').pop(), 'ALL PASS', out.slice(-600));
  // the paragraph itself: 67 glyphs, none of them glyph 0
  assert.match(out, /text 0: glyphs 67 notdef 0 /, out.slice(-600));
});

test('notdef: js backend agrees', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').pop(), 'ALL PASS', r.stdout.slice(-600));
});

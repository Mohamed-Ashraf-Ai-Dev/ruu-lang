// A short Arabic run must measure at least as wide as the glyphs it draws.
//
// The defect this guards: a two-character word measured at half its true width and drew as one
// glyph, because the number the layout box used did not come from the shaped run at all. The
// program walks the short strings a UI uses at 12, 16, 24 and 64 px and fails on any run that
// collapses to fewer glyphs than it has code points, measures narrower than the sum of its glyph
// advances, or places two glyphs at the same x.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
// The program lives beside its data module: a shape::layout_rtl caller under tests/ cannot resolve
// the font module's fill paths (examples/kit-demo-ar carries font_data.ruu beside it).
const src = new URL('../examples/kit-demo-ar/shortrun.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-shortrun-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('shortrun: interpreter, every short run measures at least its glyphs', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').pop(), 'ALL PASS', r.stdout.slice(-600));
  // the two-character word the app lane reported: two glyphs, not one
  const line = r.stdout.split('\n').find((l) => l.includes('px=16 chars=2 glyphs=2') && l.includes('ok تم'));
  assert.ok(line, 'no line for "تم" at 16 px in:\n' + r.stdout.slice(-600));
});

test('shortrun: js backend agrees with the interpreter', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 90000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 90000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').pop(), 'ALL PASS', r.stdout.slice(-600));
});

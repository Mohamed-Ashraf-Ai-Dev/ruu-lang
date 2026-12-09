// shape::measure_ltr no longer builds the layout: it sums the per-glyph advance through
// ttf::gpos_width, which shares ttf::glyph_adv with gpos_place, instead of reading the width off a
// PosLay. That is only safe if the sum is the whole of the width - cursive joins and mark
// attachment move glyphs but do not change their advances - so this runs the corpus in
// tests/gpos_width/main.ruu on the interpreter, js and llvm and requires every shape to agree.
//
// The corpus is chosen to be able to fail: Arabic with harakat (mark attachment), a lam-alef
// ligature, plain Latin, the empty string, and both cursive-chain faces, where the anchors move a
// glyph and a wrong claim about advances would show up as a mismatch rather than as a shifted
// glyph. tests/gpos_width/main.ruu prints one line per shape and ALL PASS only when every pair of
// numbers is equal, so a shape that silently stopped being compared shows up as a missing line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-gposwidth-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const file = join(dir, 'main.ruu');
writeFileSync(file, readFileSync(join(root, 'tests/gpos_width/main.ruu'), 'utf8').replaceAll('PLACE_ROOT', root));
const mods = [`--module-root=${join(root, 'tests/fonts')}`, `--module-root=${join(root, 'compiler/stdruu')}`];

const SHAPES = ['ltr-abc', 'ltr-line', 'ltr-pangram', 'ltr-empty', 'ar-plain', 'ar-harakat', 'ar-lamalef', 'ar-big', 'chain-rtl', 'chain-nortl'];

function check(out, err, label) {
  assert.match(out, /ALL PASS/, `${label}: ${out}${err}`);
  for (const shape of SHAPES) {
    assert.match(out, new RegExp(`^W ${shape} \\d+ OK$`, 'm'), `${label}: ${shape} was not compared: ${out}`);
  }
}

test('gpos_width equals the layout width: interpreter', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', file, ...mods], { encoding: 'utf8', cwd: root, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  check(r.stdout, r.stderr, 'interpreter');
});

test('gpos_width equals the layout width: js', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', '--backend=js', `--out=${out}`, file, ...mods], { encoding: 'utf8', cwd: root, timeout: 120000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: root, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  check(r.stdout, r.stderr, 'js');
});

test('gpos_width equals the layout width: llvm', () => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', `--out=${out}`, file, ...mods], { encoding: 'utf8', cwd: root, timeout: 300000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: root, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  check(r.stdout, r.stderr, 'llvm');
});

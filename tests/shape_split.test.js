// shape, bidi and shapedraw: the draw functions left shape.ruu for shapedraw.ruu and the bidi
// functions left kittext.ruu for bidi.ruu. Three claims, each against the build itself:
//   1. bidi has no import and no native call, so js and wasm build it and all of interp, js and
//      wasm print the same line (the interpreter is the reference);
//   2. a program that still calls shape::draw_ltr is refused with a located "not exported" error,
//      not resolved by some fallback;
//   3. nothing in the tree still names a moved function by its old path (the source scan below
//      reads the files, so a caller added later is caught the day it lands).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, statSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const ruu = (...a) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), ...a], { encoding: 'utf8', timeout: 100000 });
const dir = mkdtempSync(join(tmpdir(), 'ruu-shapesplit-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('bidi builds on js and wasm and prints what the interpreter prints', () => {
  const f = join(dir, 'b.ruu');
  writeFileSync(f, `import bidi;
fn main() {
  let cps: Vec<int64> = Vec::from([97, 98, 1575, 1576, 49, 50]);
  let lv = bidi::bidi_levels(&cps);
  var s = "";
  var i: uint64 = 0;
  while i < lv.len() { s = s + to_string(lv[i]); i += 1; }
  let d = bidi::display_order(&cps);
  var o = "";
  i = 0;
  while i < d.len() { o = o + to_string(d[i]) + ","; i += 1; }
  print(s + " " + o + " " + to_string(bidi::is_rtl("ab")) + to_string(bidi::is_rtl("\\u{0627}")) + to_string(bidi::mirror_of(40)) + to_string(bidi::bidi_hidden(8204)));
}
`);
  const ref = ruu('run', f);
  assert.equal(ref.status, 0, ref.stderr);
  assert.match(ref.stdout, /^\d{6} /, `unexpected reference output: ${ref.stdout}`);
  for (const be of ['js', 'wasm']) {
    const out = join(dir, be);
    const b = ruu('build', f, `--backend=${be}`, `--out=${out}`);
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, ref.stdout, `${be} printed different bytes than the interpreter`);
  }
});

test('shape::draw_ltr is gone: the call is refused at its own line', () => {
  const d = join(dir, 'p');
  for (const x of ['gfx.llvm.ruu', 'paths.ruu']) { try { readdirSync(d); } catch { spawnSync('mkdir', ['-p', d]); } copyFileSync(join(root, 'engine/gpu', x), join(d, x)); }
  const f = join(d, 'q.ruu');
  writeFileSync(f, `import shape;
import ttf;
import gfx;
fn main() {
  var c = gfx::new_canvas(10, 10);
  let f = ttf::parse(binary::zero(0));
  shape::draw_ltr(&mut c, &f, "a", 0, 0, 16, 0);
}
`);
  const r = ruu('check', f);
  assert.notEqual(r.status, 0, 'a call to a function that moved must not compile');
  assert.match(r.stderr + r.stdout, /q\.ruu:7:3: error\[E0404\]: 'draw_ltr' is not exported by module 'shape'/);
});

test('no file in the tree names a moved function by its old path', () => {
  const OLD = /shape::draw_|shape::translate|kittext::(is_rtl|display_order|bidi_levels|mirror_rtl|mirror_of|para_dir|bidi_hidden)\b/;
  const bad = [];
  const walk = (p) => {
    for (const e of readdirSync(p)) {
      if (['node_modules', '.git', 'vendor', 'docs'].includes(e)) continue;
      const q = join(p, e);
      if (statSync(q).isDirectory()) walk(q);
      else if (/\.(ruu|js|md)$/.test(e) && !q.endsWith('shape_split.test.js')) {
        readFileSync(q, 'utf8').split('\n').forEach((l, i) => { if (OLD.test(l)) bad.push(`${q.slice(root.length)}:${i + 1}`); });
      }
    }
  };
  for (const top of ['compiler', 'engine', 'examples', 'tests', 'std', 'bin']) walk(join(root, top));
  assert.deepEqual(bad, []);
});

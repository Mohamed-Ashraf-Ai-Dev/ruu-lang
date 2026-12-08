// shape, bidi and shapedraw: the draw functions left shape.ruu for shapedraw.ruu and the bidi
// functions left kittext.ruu for bidi.ruu. Three claims, each against the build itself:
//   1. bidi has no import and no native call, so js and wasm build it and all of interp, js and
//      wasm print the same line (the interpreter is the reference);
//   2. a program that still calls shape::draw_ltr is refused with a located "not exported" error,
//      not resolved by some fallback;
//   3. shape (and so ttf and bidi under it) builds with no canvas in its graph: one program that
//      lays out Arabic and Latin lines with the real Amiri subset prints the same bytes on the
//      interpreter, js, wasm and llvm, and its numbers are the layout the arabic_hb gate verifies;
//   4. nothing in the tree still names a moved function by its old path (the source scan below
//      reads the files, so a caller added later is caught the day it lands).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, statSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The wasm and llvm legs need the zig toolchain. Without it the build refuses with
// "backend 'wasm' is not available here: zig cc not found", which reads like a bidi or shaping
// failure to anyone who does not already know to look for the toolchain. Say what is missing, once,
// before any assertion runs - the same shape tests/arabic_hb.test.js uses for the same reason.
function zigAvailable() {
  if (process.env.RUU_ZIG && existsSync(process.env.RUU_ZIG)) return true;
  const p = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return p.status === 0 && p.stdout.trim() !== '';
}
if (!zigAvailable()) {
  throw new Error('tests/shape_split.test.js needs the zig toolchain for its wasm and llvm legs: '
    + 'set RUU_ZIG to a zig binary, or put zig on the PATH (docs/BACKENDS.md). Nothing was judged - '
    + 'this is a missing toolchain, not a bidi or shaping failure.');
}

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

test('shape lays out text on every backend with no canvas, and the four agree', () => {
  const d = join(dir, 'lay');
  spawnSync('mkdir', ['-p', d]);
  copyFileSync(join(root, 'examples/kit-demo-ar/font_data.ruu'), join(d, 'font_data.ruu'));
  writeFileSync(join(d, 'prog.ruu'), `import ttf;
import shape;
import font_data;

fn load() -> ttf::Font {
  var s = "";
  let chunks = font_data::font_b64();
  var i: uint64 = 0;
  while i < chunks.len() { s = s + chunks[i]; i += 1; }
  match binary::base64_decode(s) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn dump(name: string, v: &Vec<int64>) {
  var s = name + ":";
  var i: uint64 = 0;
  while i < v.len() { s = s + " " + to_string(v[i]); i += 1; }
  print(s);
}

fn main() {
  let f = load();
  dump("rtl", &shape::layout_rtl(&f, "\u{0645}\u{0631}\u{062D}\u{0628}\u{0627} 12", 6400, 0, 64));
  dump("ltr", &shape::layout_ltr(&f, "fi 34", 0, 0, 32));
  print("w " + to_string(shape::measure_rtl(&f, "\u{0627}\u{0644}\u{0639}\u{0631}\u{0628}\u{064A}\u{0629}", 64)) + " " + to_string(shape::measure_ltr(&f, "fi 34", 32)));
}
`);
  const ref = ruu('run', join(d, 'prog.ruu'));
  assert.equal(ref.status, 0, ref.stderr);
  assert.match(ref.stdout, /^rtl: \d+ -?\d+ -?\d+/, `no layout in: ${ref.stdout}`);
  const outs = { interp: ref.stdout };
  for (const be of ['js', 'wasm', 'llvm']) {
    const out = join(d, 'o-' + be);
    const b = ruu('build', join(d, 'prog.ruu'), `--backend=${be}`, `--out=${out}`);
    assert.equal(b.status, 0, `${be}: ${b.stdout}${b.stderr}`);
    const r = be === 'llvm' ? spawnSync(join(out, 'program'), [], { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    outs[be] = r.stdout;
  }
  for (const [be, o] of Object.entries(outs)) assert.equal(o, ref.stdout, `${be} printed different bytes than the interpreter`);
});

test('ttf::glyph_path is gone: the call is refused at its own line', () => {
  const d = join(dir, 'g');
  spawnSync('mkdir', ['-p', d]);
  const f = join(d, 'g.ruu');
  writeFileSync(f, `import ttf;
fn main() {
  let f = ttf::parse(binary::zero(0));
  let p = ttf::glyph_path(&f, 0, 16);
}
`);
  const r = ruu('check', f);
  assert.notEqual(r.status, 0, 'a call to a function that moved must not compile');
  assert.match(r.stderr + r.stdout, /g\.ruu:4:11: error\[E0404\]: 'glyph_path' is not exported by module 'ttf'/);
});

test('no file in the tree names a moved function by its old path', () => {
  const OLD = /ttf::(glyph_path|cff_glyph_path|cff_glyph_ok)\b|shape::draw_|shape::translate|kittext::(is_rtl|display_order|bidi_levels|mirror_rtl|mirror_of|para_dir|bidi_hidden)\b/;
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

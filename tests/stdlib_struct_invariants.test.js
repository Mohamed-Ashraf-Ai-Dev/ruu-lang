// The three structs the invariant hunt picked, and what the hunt found.
//
// The class is "parallel arrays that are one value in two halves". paths::Path was reachable because its
// fields are public, and close() indexed one array by the other's length. The hunt's question was
// whether the drawing-path structs have the same hole, and the answer turned out to be about field
// visibility rather than about checkers: of the 23 structs in the standard library with two or more
// collection fields, six keep those fields private (fontdraw::Text, fontdraw::Atlas,
// glyphatlas::Atlas, shapedraw::LayDraw, tess::Bin, text_gpu::Atlas) and cannot be put in a bad state
// from outside their module at all, and seventeen make them public.
//
// Of the three structs named for this hunt: glyphatlas::Atlas was already private and every push site
// fills its family in one run with no early return between two pushes, so it had no reachable bad state
// and needed nothing but the check. gsub::Buf had PUBLIC fields and was reachable - a program could
// build one whose masks list was shorter than its glyph list and every pass in the module walks the
// glyph list indexing the masks - so its fields are private now and buf_new is the only way in.
// ttf::PosLay keeps public fields because the shaper reads them, so it carries the check instead.
//
// `consistent` IS TEST-TIME AND DEBUG-TIME ONLY. glyphatlas, gsub and ttf::PosLay are the text and
// drawing path, and a walk over eleven parallel arrays after every push would cost more than the bug it
// catches. The production guarantee is the constructor and the private field, not a runtime check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-invariants-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(name, src, { expectFail = false } = {}) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const r = spawnSync(process.execPath, [ruu, 'run', f, `--module-root=${join(root, 'engine', 'gpu')}`], { encoding: 'utf8', timeout: 120000, cwd: root });
  if (!expectFail) assert.equal(r.status, 0, r.stderr);
  return r;
}

test('gsub::buf_new makes the two halves one value: a short masks list is padded, not accepted', () => {
  const r = run('buf', `import gsub;

fn main() {
  var gl: Vec<int64> = Vec::new();
  gl.push(1); gl.push(2); gl.push(3);
  var m: Vec<int64> = Vec::new();
  m.push(0);
  let b = gsub::buf_new(gl, m);
  print("consistent=" + to_string(gsub::consistent(&b)) + " len=" + to_string(gsub::buf_len(&b)) + " m2=" + to_string(gsub::buf_mask(&b, 2)));
}
`);
  // mask 2 was never supplied, so it carries the global mask rather than being out of range.
  assert.match(r.stdout, /^consistent=true len=3 m2=16$/m, r.stdout);
});

test('a gsub::Buf cannot be built from outside its module, so the halves cannot disagree', () => {
  const r = run('buf-direct', `import gsub;

fn main() {
  let b = gsub::Buf { g: Vec::new(), m: Vec::new() };
  print("built " + to_string(gsub::consistent(&b)));
}
`, { expectFail: true });
  assert.notEqual(r.status, 0, 'the literal compiled: the fields are public again');
  assert.match(r.stderr, /field 'g' of 'gsub::Buf' is not marked 'pub' and is private to its module/, r.stderr);
});

test('glyphatlas::Atlas is consistent when empty, and its arrays are private', () => {
  const r = run('atlas', `import glyphatlas;

fn main() {
  let a = glyphatlas::empty();
  print("consistent=" + to_string(glyphatlas::consistent(&a)) + " glyphs=" + to_string(glyphatlas::glyphs(&a)));
}
`);
  assert.match(r.stdout, /^consistent=true glyphs=0$/m, r.stdout);

  const bad = run('atlas-direct', `import glyphatlas;

fn main() {
  let a = glyphatlas::Atlas { baked: 0 };
  print("built");
}
`, { expectFail: true });
  assert.notEqual(bad.status, 0, 'the literal compiled: the atlas fields are public again');
});

test('a positioned run from the real shaper keeps its seven arrays in step', () => {
  const font = join(root, 'examples', 'kit-demo', 'amiri_subset.ttf');
  const r = run('poslay', `import ttf;

fn main() {
  let d = match fs::read_bytes("${font}") { Ok(b) => { b } Err(e) => { print("nofont " + e.code); return; } };
  let f = ttf::parse(d);
  if !f.ok { print("parse failed"); return; }
  var gids: Vec<int64> = Vec::new();
  var i: int64 = 0;
  while i < 6 { gids.push(ttf::glyph_id(&f, 65 + i)); i = i + 1; }
  let p = ttf::gpos_place(&f, &gids, 32, false);
  print("consistent=" + to_string(ttf::pos_lay_consistent(&p)) + " n=" + to_string(p.x.len() as int64));
}
`);
  assert.match(r.stdout, /^consistent=true n=6$/m, r.stdout);
});

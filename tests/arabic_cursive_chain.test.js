import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Cursive CHAINS, which the 360-string corpus never contains.
//
// Every cursive position in the corpus is a single pair in its own string, so no glyph there is
// both a child and a parent. On one pair, "the earlier glyph moves" and "the later glyph moves"
// give the same relative geometry - they differ by a translation of the whole pair - so a corpus
// of pairs cannot tell the two readings apart, and neither can a relative anchor check.
//
// Two committed fixtures settle it, both recorded from HarfBuzz 15.0.0 by
// tools/arabic_cursive_chain.py (a-b-c-d, every exit anchor (0,0), every entry (400,100)):
//   cursive_chain.ttf        lookupflag RightToLeft: the EARLIER glyph is the child, so the chain
//                            hangs off its end and HarfBuzz places it at 300/200/100/0 units
//   cursive_chain_nortl.ttf  no flag: the LATER glyph is the child and the offsets negate, so the
//                            chain hangs off its start at 0/-100/-200/-300 units
// The reader used to apply each pair's anchor difference on its own, which puts the flagged chain
// at 100/100/100/0 - the first link right and every link after it wrong. This test fails on that
// code and passes with the child-to-parent propagation in ttf::gpos_place.
const root = new URL('..', import.meta.url).pathname;

function expected(name) {
  const txt = readFileSync(join(root, 'tests/arabic_hb', name), 'utf8').split('\n');
  const line = txt.find((l) => l.startsWith('Y '));
  assert.ok(line, `no Y line in ${name}`);
  return line.split(' ').slice(1).map((t) => Number(t.split(':')[1]));   // font units, y up
}

// HarfBuzz's y is font units, y up; the layout's is 1/256 px, screen down. At 1000 px on a
// 1000-upem face one font unit is exactly 256 of those, so the conversion is exact - and -0 has to
// be normalised, because assert.deepEqual tells it apart from 0.
const screen = (v) => (v === 0 ? 0 : -v * 256);

const program = `import ttf;

fn load(path: string) -> ttf::Font {
  match fs::read_bytes(path) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn probe(tag: string, path: string) {
  let f = load(path);
  var g: Vec<int64> = Vec::new();
  g.push(1); g.push(2); g.push(3); g.push(4);
  let a = ttf::gpos_apply(&f, &g);
  // 1000 px on a 1000-upem face: one font unit is exactly 256 of the layout's 1/256 px, so the
  // comparison below is in whole font units and rounding cannot hide a wrong chain.
  let p = ttf::gpos_place(&f, &g, 1000, true);
  var line = "L " + tag;
  var k: uint64 = 0;
  while k < 4 { line = line + " " + to_string(a.cur[k]); k += 1; }
  print(line);
  k = 0;
  while k < 4 { print("P " + tag + " " + to_string(g[k]) + " " + to_string(p.y[k])); k += 1; }
}

fn main() {
  probe("rtl", "cursive_chain.ttf");
  probe("nortl", "cursive_chain_nortl.ttf");
}
`;

let rows;
function run() {
  if (rows) return rows;
  const d = mkdtempSync(join(tmpdir(), 'ruu-curschain-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/cursive_chain.ttf', 'cursive_chain.ttf'],
      ['tests/arabic_hb/cursive_chain_nortl.ttf', 'cursive_chain_nortl.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'cursive_chain', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    rows = r.stdout.trim().split('\n').filter(Boolean);
    return rows;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

function links(tag) {
  const line = run().find((l) => l.startsWith('L ' + tag));
  assert.ok(line, `no L ${tag} line`);
  return line.split(' ').slice(2).map(Number);
}

function ys(tag) {
  return run().filter((l) => l.startsWith('P ' + tag + ' ')).map((l) => Number(l.split(' ')[3]));
}

test('a cursive chain hangs off its end when the lookup sets RightToLeft', () => {
  const l = links('rtl');
  // cur[k] is the earlier glyph of the link that glyph k's entry meets: glyph 0 has none
  assert.deepEqual(l, [-1, 0, 1, 2]);
  const want = expected('cursive_chain_expected.txt');
  assert.deepEqual(want, [300, 200, 100, 0], 'the committed HarfBuzz table is the flagged reading');
  assert.deepEqual(ys('rtl'), want.map(screen));
});

test('a cursive chain hangs off its start when the lookup does not set RightToLeft', () => {
  const want = expected('cursive_chain_nortl_expected.txt');
  assert.deepEqual(want, [0, -100, -200, -300], 'the committed HarfBuzz table is the unflagged reading');
  assert.deepEqual(ys('nortl'), want.map(screen));
});

test('the two fixtures really are a chain, not four independent pairs', () => {
  // Two glyphs are both a child of one link and the parent of another. Without that this test
  // would pass on the per-pair reading it exists to catch.
  for (const tag of ['rtl', 'nortl']) {
    const l = links(tag);
    const parents = new Set(l.filter((v) => v >= 0));
    const both = l.filter((v, k) => v >= 0 && parents.has(k));
    assert.equal(both.length, 2, `${tag}: glyphs that are both child and parent`);
  }
  assert.notDeepEqual(ys('rtl'), ys('nortl'), 'the flag must change the result');
});

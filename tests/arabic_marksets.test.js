import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Runtime GPOS regressions, no fontTools or native compiler needed. The synthetic lookup is a
// SinglePos over two class-3 marks, filtered to only one of them by GDEF 1.2. With no sets the
// filter is absent, matching HB's GDEF mark_set_covers behaviour. GDEF +8 is a decoy LigCaretList:
// only +12 points at the sets. The real Amiri bytes provide the PairPos and cursive evidence.
const root = new URL('..', import.meta.url).pathname;
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 65535); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const cat = (...xs) => Buffer.concat(xs);
function fixture(sets, positioned = true) {
  const cov = cat(u16(1), u16(2), u16(2), u16(3));
  const single = cat(u16(1), u16(8), u16(1), u16(73), cov);
  const lookup = cat(u16(1), u16(16), u16(1), u16(10), u16(0), single);
  const lookups = cat(u16(1), u16(4), lookup);
  const script = cat(u16(1), Buffer.from('arab'), u16(8), u16(4), u16(0),
    u16(0), u16(65535), u16(1), u16(0));
  const features = cat(u16(1), Buffer.from('mark'), u16(8), u16(0), u16(1), u16(0));
  const gpos = cat(u32(65536), u16(10), u16(10 + script.length),
    u16(10 + script.length + features.length), script, features, lookups);
  const classes = cat(u16(1), u16(2), u16(2), u16(3), u16(3));
  const gdef = cat(u32(65538), u16(14), u16(0), u16(24), u16(0), u16(sets ? 26 : 0),
    classes, u16(0), u16(1), u16(1), u32(8), u16(1), u16(1), u16(2));
  const head = Buffer.alloc(54); head.writeUInt16BE(1000, 18);
  const hhea = Buffer.alloc(36); hhea.writeUInt16BE(4, 34);
  const tables = [['head', head], ['hhea', hhea], ['maxp', cat(u32(65536), u16(4))],
    ['hmtx', cat(...Array.from({ length: 4 }, () => cat(u16(500), u16(0))))], ['GDEF', gdef]];
  if (positioned) tables.push(['GPOS', gpos]);
  let off = 12 + tables.length * 16;
  const dirs = tables.map(([tag, b]) => { const d = cat(Buffer.from(tag), u32(0), u32(off), u32(b.length)); off += b.length; return d; });
  return cat(u32(65536), u16(tables.length), Buffer.alloc(6), ...dirs, ...tables.map(t => t[1]));
}
const b64 = b => b.toString('base64');
const vec = ns => ns.map(n => `g.push(${n});`).join(' ');
const amiri = readFileSync(join(root, 'examples/kit-demo-ar/amiri_subset.ttf'));
const program = `import ttf;
fn load(s: string) -> ttf::Font {
  match binary::base64_decode(s) {
    Ok(d) => { return ttf::parse(d); }
    Err(e) => { return ttf::empty_font(binary::zero(0)); }
  }
}
fn filtered(s: string) {
  let f = load(s);
  var g: Vec<int64> = Vec::new(); g.push(2); g.push(3);
  let a = ttf::gpos_apply(&f, &g);
  let a0 = ttf::pos_adj_at(&a, 0); let a1 = ttf::pos_adj_at(&a, 1);
  print("filter {a0.xpl} {a1.xpl}");
}
fn main() {
  filtered("${b64(fixture(true))}");
  filtered("${b64(fixture(false))}");
  let f = load("${b64(fixture(false, false))}");
  var g: Vec<int64> = Vec::new(); g.push(0); g.push(1);
  let a = ttf::gpos_apply(&f, &g);
  let p = ttf::gpos_place(&f, &g, 1000, false);
  let a0 = ttf::pos_adj_at(&a, 0);
  print("absent {f.gpos} {a.ok} {a0.xpl} {a0.xadv} {p.x[0]} {p.x[1]} {p.w}");
  let real = load("${b64(amiri)}");
  // The ids come from the face: alef U+0627 and the small high maddah U+06E4. A literal id is a
  // position in one build of a face - the shipped subset was rebuilt on 2026-12-08 and they moved
  // from 37 and 219 to 38 and 224 - so a fixture that spells ids out tests a different glyph each
  // time, and says "PairPos is broken" when the face moved.
  var pair: Vec<int64> = Vec::new();
  pair.push(ttf::glyph_id(&real, 0x0627)); pair.push(ttf::glyph_id(&real, 0x06e4));
  let pa = ttf::gpos_apply(&real, &pair);
  let pa0 = ttf::pos_adj_at(&pa, 0);
  print("pair {pa0.xpl} {pa0.xadv}");
  // Cursive forms are not code points, so they are named: the post table's names travel with the
  // glyphs when the face is rebuilt, where the ids they sit at do not.
  var c: Vec<int64> = Vec::new(); ${['g2684', 'g3552', 'g1756', 'g1571', 'g3459', 'g3478'].map(n => `c.push(ttf::glyph_by_name(&real, "${n}"));`).join(' ')}
  let ca = ttf::gpos_apply(&real, &c);
  let cp = ttf::gpos_place(&real, &c, 64, true);
  let ca1 = ttf::pos_adj_at(&ca, 1);
  print("cursive {ca1.cur} {ca1.cex} {ca1.cey} {ca1.cenx} {ca1.ceny} {cp.y[0]} {cp.y[1]}");
  print("face num_glyphs {real.num_glyphs} cmap {ttf::cmap_count(&real)}");
}`;
let rows;
function run() {
  if (rows) return rows;
  const d = mkdtempSync(join(tmpdir(), 'ruu-gpos-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.ruu', 'gfx.ruu']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'gpos_regressions', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    rows = r.stdout.trim().split('\n');
    return rows;
  } finally { rmSync(d, { recursive: true, force: true }); }
}
test('mark filtering sets: GDEF +12, covered and excluded marks, and absent-set HB behaviour', () => {
  assert.deepEqual(run().slice(0, 2), ['filter 73 0', 'filter 73 73']);
});
test('font without GPOS: native advances only, no generated positioning fallback', () => {
  assert.equal(run()[2], 'absent 0 false 0 0 0 128000 256000');
});
test('PairPos carries BOTH XPlacement and XAdvance (#355, alef and maddah)', () => {
  assert.equal(run()[3], 'pair 73 146');
});
test('cursive reads both anchors and moves the PARENT in y, not the child (#67)', () => {
  // Font anchors: exit (0,254), entry (55,235). HB reference #67 parent y=19 font units,
  // child y=0, or 311 and 0 at 64px in screen-down 1/256px. Removing parent-y fails this.
  assert.equal(run()[4], 'cursive 0 0 254 55 235 311 0');
});

test('the fixture face is the one these ids belong to', () => {
  // A tripwire, not a contract. The ids above are looked up in the face, so a rebuilt face does not
  // break them; the expected placements and anchors do belong to one face, though, and this line is
  // what turns a failure into "the face moved" instead of a report that PairPos or cursive is wrong.
  // Moved with the --font-full face: 5681 glyphs, 1493 cmap entries (was 4324 and 1287).
  assert.equal(run()[5], 'face num_glyphs 5681 cmap 1493');
});

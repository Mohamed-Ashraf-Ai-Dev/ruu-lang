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
  print("filter {a.xpl[0]} {a.xpl[1]}");
}
fn main() {
  filtered("${b64(fixture(true))}");
  filtered("${b64(fixture(false))}");
  let f = load("${b64(fixture(false, false))}");
  var g: Vec<int64> = Vec::new(); g.push(0); g.push(1);
  let a = ttf::gpos_apply(&f, &g);
  let p = ttf::gpos_place(&f, &g, 1000, false);
  print("absent {f.gpos} {a.ok} {a.xpl[0]} {a.xadv[0]} {p.x[0]} {p.x[1]} {p.w}");
  let real = load("${b64(amiri)}");
  // alef isolated form (U+FE8D) and small high meem isolated form (U+06E4), by codepoint: the
  // numbers were 37 and 219 in the old kit charset and moved with the full-Arabic font.
  var pair: Vec<int64> = Vec::new(); pair.push(ttf::glyph_id(&real, 0xFE8D)); pair.push(ttf::glyph_id(&real, 0x6E4));
  let pa = ttf::gpos_apply(&real, &pair);
  print("pair {pa.xpl[0]} {pa.xadv[0]}");
  var c: Vec<int64> = Vec::new(); ${vec([2450, 3318, 1524, 1339, 3225, 3244]).replaceAll('g.push', 'c.push')}
  let ca = ttf::gpos_apply(&real, &c);
  let cp = ttf::gpos_place(&real, &c, 64, true);
  print("cursive {ca.cur[1]} {ca.cex[1]} {ca.cey[1]} {ca.cenx[1]} {ca.ceny[1]} {cp.y[0]} {cp.y[1]}");
}`;
let rows;
function run() {
  if (rows) return rows;
  const d = mkdtempSync(join(tmpdir(), 'ruu-gpos-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu']])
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
// The six ids above are GSUB form glyphs (no cmap entry), so they stay numeric: 2165, 2747, 1458,
// 1273, 2680 and 2693 in the old kit charset, moved with the full-Arabic font's glyph order, and
// moved again with the Extended-A rebuild (5302 -> 5387 glyphs). They were re-derived by glyph NAME
// (g2684, g3552, g1756, g1571, g3459, g3478 in both fonts), not by guessing: the names are unchanged,
// so the same six glyphs and the same anchors are read. The expectation below did not change.
test('cursive reads both anchors and moves the PARENT in y, not the child (#67)', () => {
  // Font anchors: exit (0,254), entry (55,235). HB reference #67 parent y=19 font units,
  // child y=0, or 311 and 0 at 64px in screen-down 1/256px. Removing parent-y fails this.
  assert.equal(run()[4], 'cursive 0 0 254 55 235 311 0');
});

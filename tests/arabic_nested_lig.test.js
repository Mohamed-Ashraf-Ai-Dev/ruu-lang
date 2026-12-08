import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A component can itself be a ligature. When a ligature is formed from one, HarfBuzz re-stamps the
// marks inside it: a mark that was component 1 of the inner ligature becomes the component of the
// outer ligature that contains that inner one, and marks that follow the last component are walked
// forward and re-stamped too. The reader stamped a mark once, when the ligature that swallowed it
// was formed, and never revisited it, so a mark inside a nested ligature kept the inner ligature's
// id and MarkLigPos fell back to the last component.
//
// The fixture (tools/make_nested_lig_fixture.py) ligates B+C into BC over an IgnoreMarks lookup,
// leaving the mark at component 1 of BC, then ligates A+BC into ABC. MarkLigPos puts component 0 at
// (0,700), 1 at (0,300), 2 at (0,100). HarfBuzz's recorded answer is G 5:0,0 6:-500,300: the mark
// belongs to component 1 of ABC, the component that holds the inner ligature.
const root = new URL('..', import.meta.url).pathname;

function expected(name) {
  const txt = readFileSync(join(root, 'tests/arabic_hb', name), 'utf8').split('\n');
  const line = txt.find((l) => l.startsWith('G '));
  assert.ok(line, `no G line in ${name}`);
  return line.split(' ').slice(1).map((t) => {
    const [g, xy] = t.split(':');
    const [x, y] = xy.split(',');
    return { gid: Number(g), x: Number(x), y: Number(y) };
  });
}

const program = `import ttf;
import gsub;

fn load(p: string) -> ttf::Font {
  match fs::read_bytes(p) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn main() {
  let f = load("nested_lig.ttf");
  let gs = gsub::find_table(f.data, 1196643650);   // GSUB
  let gd = gsub::find_table(f.data, 1195656518);   // GDEF
  let lang = gsub::lang_tag("ar");
  var cps: Vec<int64> = Vec::new();
  cps.push(0x61); cps.push(0x62); cps.push(0x301); cps.push(0x63);   // a b mark c
  let sb = gsub::shape_arabic_buf(f.data, gs, gd, &f, cps, lang);
  var line = "";
  var k: uint64 = 0;
  while k < sb.g.len() { line = line + " " + to_string(sb.g[k]); k += 1; }
  print("glyphs" + line);
  let a = ttf::gpos_apply_lig(&f, &sb.g, &sb.lid, &sb.lc);
  print("mark " + to_string(a.att[1]) + " " + to_string(a.adx[1]) + " " + to_string(a.ady[1]));
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-nestlig-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/nested_lig.ttf', 'nested_lig.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'nestlig', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a mark inside a nested ligature attaches to the component that holds it, as HarfBuzz does', () => {
  const want = expected('nested_lig_expected.txt');
  assert.deepEqual(want.map((g) => g.gid), [5, 6], 'the fixture ligates twice and keeps the mark');
  assert.equal(want[1].y, 300, 'HarfBuzz attaches the mark to component 1 of ABC');
  const glyphs = run().find((l) => l.startsWith('glyphs ')).split(' ').slice(1).map(Number);
  assert.deepEqual(glyphs, [5, 6], 'shaping forms ABC and keeps the mark');
  const mark = run().find((l) => l.startsWith('mark ')).split(' ').slice(1).map(Number);
  assert.deepEqual(mark, [0, 0, want[1].y]);
});

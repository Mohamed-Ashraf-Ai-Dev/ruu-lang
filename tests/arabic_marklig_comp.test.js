import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A mark that came out of a ligature belongs to the component it was written against; a mark that
// merely follows a ligature belongs to the last one. HarfBuzz tells them apart by the ligature id
// and component index the ligature substitution stamped on the mark, and the reader used to always
// take the last component.
//
// The fixture (tools/make_marklig_comp_fixture.py) ligates a+b into ab over an IgnoreMarks lookup,
// so the mark in "a mark b" is swallowed by the ligature with component 1. MarkLigPos puts
// component 0 at (0,700) and component 1 at (0,100): the y offset on the mark names the component.
// HarfBuzz's recorded answer is G 4:0,0 3:-500,700, i.e. component 0.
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
  let f = load("marklig_comp.ttf");
  let gs = gsub::find_table(f.data, 1196643650);   // GSUB
  let gd = gsub::find_table(f.data, 1195656518);   // GDEF
  let lang = gsub::lang_tag("ar");
  var cps: Vec<int64> = Vec::new();
  cps.push(0x61); cps.push(0x301); cps.push(0x62);   // a mark b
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
  const d = mkdtempSync(join(tmpdir(), 'ruu-mlcomp-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/marklig_comp.ttf', 'marklig_comp.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'mlcomp', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a mark that came out of a ligature attaches to its own component, as HarfBuzz places it', () => {
  const want = expected('marklig_comp_expected.txt');
  assert.deepEqual(want.map((g) => g.gid), [4, 3], 'the fixture ligates a+b and keeps the mark');
  assert.equal(want[1].y, 700, 'HarfBuzz attaches the mark to component 0');
  const glyphs = run().find((l) => l.startsWith('glyphs ')).split(' ').slice(1).map(Number);
  assert.deepEqual(glyphs, [4, 3], 'shaping ligates a+b and keeps the mark');
  const mark = run().find((l) => l.startsWith('mark ')).split(' ').slice(1).map(Number);
  // att 0: attached to the ligature; adx 0: same x anchor; ady 700: component 0's anchor, not the
  // last component's 100
  assert.deepEqual(mark, [0, 0, want[1].y]);
});

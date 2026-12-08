import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A substitution copies the whole glyph info to every glyph it outputs, so a multiple substitution
// carries a mark's ligature id and component index onto each replacement instead of clearing them.
// The reader cleared them, which dropped a mark that went through a multiple substitution back to
// MarkLigPos's last-component fallback.
//
// The fixture (tools/make_multisub_mark_fixture.py) ligates A+B into L over an IgnoreMarks lookup,
// leaving the mark at component 1 of L, then turns the mark into m1 m2. MarkLigPos puts component 0
// at (0,700) and component 1 at (0,100). HarfBuzz's recorded answer is
// G 3:0,0 5:-500,700 6:-500,700: both outputs kept component 1 and attach to component 0.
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
  let f = load("multisub_mark.ttf");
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
  print("marks " + to_string(a.att[1]) + " " + to_string(a.ady[1]) + " "
    + to_string(a.att[2]) + " " + to_string(a.ady[2]));
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-multisub-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/multisub_mark.ttf', 'multisub_mark.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'multisub', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a mark keeps its component through a multiple substitution, as HarfBuzz keeps it', () => {
  const want = expected('multisub_mark_expected.txt');
  assert.deepEqual(want.map((g) => g.gid), [3, 5, 6], 'the fixture ligates and splits the mark');
  assert.deepEqual([want[1].y, want[2].y], [700, 700], 'HarfBuzz keeps component 1 on both outputs');
  const glyphs = run().find((l) => l.startsWith('glyphs ')).split(' ').slice(1).map(Number);
  assert.deepEqual(glyphs, [3, 5, 6], 'shaping ligates A+B and splits the mark');
  const marks = run().find((l) => l.startsWith('marks ')).split(' ').slice(1).map(Number);
  // both attached to the ligature (att 0) at component 0's anchor, not the last component's 100
  assert.deepEqual(marks, [0, want[1].y, 0, want[2].y]);
});

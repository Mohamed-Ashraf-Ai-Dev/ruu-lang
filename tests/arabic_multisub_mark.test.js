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
// The fixtures (tools/make_multisub_mark_fixture.py) ligate A+B into L over an IgnoreMarks lookup,
// leaving the mark at component 1 of L, then split the mark into two and into three. MarkLigPos puts
// component 0 at (0,700) and component 1 at (0,100). HarfBuzz records every output at y 700: all of
// them kept component 1. Two fixtures rather than one because the gate cannot see this path, so the
// fixture is the whole evidence, and one example is an example rather than a rule.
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

function program(font, marks) {
  const idx = Array.from({ length: marks }, (_, i) => i + 1);
  const fields = idx.map((i) => `" " + to_string(a.att[${i}]) + " " + to_string(a.ady[${i}])`).join(' + ');
  return `import ttf;
import gsub;

fn load(p: string) -> ttf::Font {
  match fs::read_bytes(p) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn main() {
  let f = load("${font}");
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
  print("marks" + ${fields});
}
`;
}

const cache = new Map();
function run(font, marks) {
  const key = font + marks;
  if (cache.has(key)) return cache.get(key);
  const d = mkdtempSync(join(tmpdir(), 'ruu-multisub-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      [`tests/arabic_hb/${font}`, font]])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'multisub', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program(font, marks));
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split('\n').filter(Boolean);
    cache.set(key, lines);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const [font, marks] of [['multisub_mark.ttf', 2], ['multisub_mark3.ttf', 3]]) {
  test(`a mark keeps its component through a ${marks}-way multiple substitution, as HarfBuzz keeps it`, () => {
    const want = expected(font.replace(/\.ttf$/, '_expected.txt'));
    assert.equal(want.length, marks + 1, 'the ligature plus every output');
    assert.deepEqual(want.map((g) => g.gid), [3, 5, 6, 7].slice(0, marks + 1), 'ligature then the splits');
    assert.deepEqual(want.slice(1).map((g) => g.y), Array(marks).fill(700),
      'HarfBuzz keeps component 1 on every output');
    const lines = run(font, marks);
    const glyphs = lines.find((l) => l.startsWith('glyphs ')).split(' ').slice(1).map(Number);
    assert.deepEqual(glyphs, want.map((g) => g.gid), 'shaping ligates A+B and splits the mark');
    const flat = lines.find((l) => l.startsWith('marks ')).split(' ').slice(1).map(Number);
    const got = [];
    for (let i = 0; i < marks; i++) got.push(flat[2 * i], flat[2 * i + 1]);
    // every output attached to the ligature (att 0) at component 0's anchor, not the last one's 100
    assert.deepEqual(got, want.slice(1).flatMap((g) => [0, g.y]));
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// HarfBuzz's MarkBasePosFormat1::apply sets the input iterator's lookup props to
// LookupFlag::IgnoreMarks before searching back for the base - it replaces the lookup's own flags
// rather than adding to them - so IgnoreBaseGlyphs or IgnoreLigatures on a MarkBasePos lookup does
// not make the mark skip past a nearer base to a farther one. The reader walked back with the
// lookup's own flags, so a MarkBasePos carrying IgnoreBaseGlyphs found no base at all.
//
// The fixture (tools/make_markbase_skip_fixture.py) has base1 (anchor 0,700), base2 (0,300) and a
// mark, with the MarkBasePos carrying LookupFlag IgnoreBaseGlyphs. Text is base1 base2 mark, so the
// nearest non-mark glyph is base2. HarfBuzz's recorded answer is G 1:0,0 2:0,0 3:-500,300.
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

fn load(p: string) -> ttf::Font {
  match fs::read_bytes(p) {
    Ok(b) => { return ttf::parse(b); }
    Err(e) => { return ttf::parse(binary::zero(0)); }
  }
}

fn main() {
  let f = load("markbase_skip.ttf");
  var g: Vec<int64> = Vec::new();
  g.push(1); g.push(2); g.push(3);        // base1 base2 mark
  let a = ttf::gpos_apply(&f, &g);
  print("mark " + to_string(a.att[2]) + " " + to_string(a.adx[2]) + " " + to_string(a.ady[2]));
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-mbskip-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/markbase_skip.ttf', 'markbase_skip.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'mbskip', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a MarkBasePos lookup flag does not narrow the search for the base, as in HarfBuzz', () => {
  const want = expected('markbase_skip_expected.txt');
  assert.equal(want[2].y, 300, 'HarfBuzz attaches the mark to base2, the nearest non-mark glyph');
  const mark = run().find((l) => l.startsWith('mark ')).split(' ').slice(1).map(Number);
  // attached to glyph 1 (base2, the second glyph), at base2's anchor
  assert.deepEqual(mark, [1, 0, want[2].y]);
});

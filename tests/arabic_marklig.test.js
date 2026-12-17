import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// MarkLigPos (GPOS type 5): a mark on a LIGATURE glyph.
//
// The Amiri subset this project embeds maps lam-alef to Presentation Forms codepoints, so it has no
// ligature glyph carrying marks and no type-5 lookup anywhere - which is why the 360-string corpus
// cannot say whether the reader implements it. A real Arabic font whose lam-alef IS a ligature
// glyph sends every mark that follows it through exactly this lookup, and a reader that skips the
// type leaves those marks sitting on the baseline.
//
// The fixture (tests/arabic_hb/marklig.ttf, built by tools/make_marklig_fixture.py) is unambiguous:
// "a b" ligates to "lig", whose two components carry anchors (500,700) and (300,500), and the mark
// anchor is (0,0). HarfBuzz attaches the mark to the LAST component - (300,500) - because the mark
// is not itself part of the ligature substitution, so the numbers say which component was read.
const root = new URL('..', import.meta.url).pathname;

function expected() {
  const txt = readFileSync(join(root, 'tests/arabic_hb/marklig_expected.txt'), 'utf8').split('\n');
  const line = txt.find((l) => l.startsWith('G '));
  assert.ok(line, 'no G line in marklig_expected.txt');
  return line.split(' ').slice(1).map((t) => {
    const [g, xy] = t.split(':');
    const [x, y] = xy.split(',').map(Number);
    return { gid: Number(g), x, y };
  });
}

const program = `import ttf;

fn main() {
  match fs::read_bytes("marklig.ttf") {
    Err(e) => { print("read error " + e.code); }
    Ok(b) => {
      let f = ttf::parse(b);
      var g: Vec<int64> = Vec::new();
      g.push(3); g.push(4);          // the ligature, then the mark
      let a = ttf::gpos_apply(&f, &g);
      // 1000 px on a 1000-upem face: one font unit is exactly 256 of the layout's 1/256 px
      let p = ttf::gpos_place(&f, &g, 1000, true);
      print("att " + to_string(a.att[1]));
      print("adx " + to_string(a.adx[1]));
      print("ady " + to_string(a.ady[1]));
      print("y " + to_string(p.y[1]));
    }
  }
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-marklig-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/marklig.ttf', 'marklig.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'marklig', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

function field(name) {
  const line = run().find((l) => l.startsWith(name + ' '));
  assert.ok(line, `no ${name} line`);
  return line.split(' ').slice(1).map(Number);
}

test('a mark on a ligature attaches through MarkLigPos to the component HarfBuzz picks', () => {
  const want = expected();
  const mark = want.find((e) => e.gid === 4);
  assert.deepEqual(mark, { gid: 4, x: 300, y: 500 }, 'the committed HarfBuzz table says the last component');
  assert.equal(field('att')[0], 0, 'the mark attaches to the ligature, the glyph before it');
  assert.equal(field('adx')[0], mark.x, 'x offset is the component anchor minus the mark anchor');
  assert.equal(field('ady')[0], mark.y, 'y offset is the component anchor minus the mark anchor');
});

test('the ligature mark lands above the baseline, not on it', () => {
  const [y] = field('y');
  // screen down, 1/256 px: the 500-unit anchor is 128000 of them above the baseline
  assert.equal(y, -128000);
  // and it is not the FIRST component's anchor (500,700), which is what reading the wrong
  // component would give
  assert.notEqual(y, -700 * 256);
});

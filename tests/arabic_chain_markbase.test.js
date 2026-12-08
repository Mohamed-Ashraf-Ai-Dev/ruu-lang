import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A chained-context record runs the lookup it names, and that lookup can be any type. The reader
// used to apply records through a private copy of the positioning code that knew only SinglePos and
// PairPos, so a rule naming a MarkBasePos did nothing at all - and Amiri's chained rules name only
// SinglePos and PairPos, so the corpus could never show the hole.
//
// The fixture (tools/make_chain_markbase_fixture.py) has one MarkBasePos that attaches a mark at
// (0,600) and one chained lookup that names it, matching the mark with the base behind it. The
// feature names only the chained lookup, so the offset on the mark can only come from the record
// running the named lookup.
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

fn probe(tag: string, p: string) {
  let f = load(p);
  var g: Vec<int64> = Vec::new();
  g.push(1); g.push(2);               // base mark
  let a = ttf::gpos_apply(&f, &g);
  // att is the glyph a mark attached to, adx/ady the attachment offset; the caller composes them
  // into final positions, so this reads the attachment itself rather than the composed position
  print(tag + " " + to_string(a.att[1]) + " " + to_string(a.adx[1]) + " " + to_string(a.ady[1]));
}

fn main() {
  probe("markbase", "chain_markbase.ttf");
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-chainmb-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/chain_markbase.ttf', 'chain_markbase.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'chainmb', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

test('a chained rule that names a MarkBasePos attaches the mark where HarfBuzz attaches it', () => {
  // HarfBuzz's recorded answer for this font is G 1:0,0 2:-500,600. The 600 is the attachment the
  // MarkBasePos makes; the -500 on x is HarfBuzz's mark-advance zeroing, which the shaping pipeline
  // applies on top of the attachment, so the assertion here is on the attachment itself: the mark
  // attached to the base (att 0) at the anchor difference (adx 0, ady 600).
  const want = expected('chain_markbase_expected.txt');
  assert.equal(want.length, 2);
  assert.deepEqual([want[1].x, want[1].y], [-500, 600], 'the fixture puts the mark at -500,600');
  const got = run().find((l) => l.startsWith('markbase ')).split(' ').slice(1).map(Number);
  assert.deepEqual(got, [0, 0, want[1].y]);
});

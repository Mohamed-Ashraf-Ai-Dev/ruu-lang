import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// ChainContextPos formats 1 and 2 - the glyph-rule and class-rule forms of a chained-context
// lookup. Amiri uses format 3 only, so the corpus never meets either of these and a reader that
// skipped them would look complete on every font this project ships while dropping the chained
// adjustments of a font that does use them.
//
// The fixtures (tools/make_chainctx_fixture.py) each have one chained lookup that names a SinglePos
// giving b an XPlacement of +50 at input position 1, and the feature names only the chained lookup.
// So the +50 on b can only come from the rule matching and its record running. Format 1 states the
// rule with glyph ids, format 2 with classes - and the class form orders its rule sets by the first
// input glyph's CLASS, not by coverage index, which is the part that is easy to get wrong.
const root = new URL('..', import.meta.url).pathname;

function expected(name) {
  const txt = readFileSync(join(root, 'tests/arabic_hb', name), 'utf8').split('\n');
  const line = txt.find((l) => l.startsWith('G '));
  assert.ok(line, `no G line in ${name}`);
  return line.split(' ').slice(1).map((t) => {
    const [g, xy] = t.split(':');
    return { gid: Number(g), x: Number(xy.split(',')[0]) };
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
  g.push(1); g.push(2); g.push(3);        // a b c
  let a = ttf::gpos_apply(&f, &g);
  print(tag + " " + to_string(a.xpl[0]) + " " + to_string(a.xpl[1]) + " " + to_string(a.xpl[2]));
}

fn main() {
  probe("fmt1", "chainctx_fmt1.ttf");
  probe("fmt2", "chainctx_fmt2.ttf");
}
`;

let lines;
function run() {
  if (lines) return lines;
  const d = mkdtempSync(join(tmpdir(), 'ruu-chainctx-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      ['tests/arabic_hb/chainctx_fmt1.ttf', 'chainctx_fmt1.ttf'],
      ['tests/arabic_hb/chainctx_fmt2.ttf', 'chainctx_fmt2.ttf']])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'chainctx', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program);
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    lines = r.stdout.trim().split('\n').filter(Boolean);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

function xpl(tag) {
  const line = run().find((l) => l.startsWith(tag + ' '));
  assert.ok(line, `no ${tag} line`);
  return line.split(' ').slice(1).map(Number);
}

for (const [tag, file] of [['fmt1', 'chainctx_fmt1_expected.txt'], ['fmt2', 'chainctx_fmt2_expected.txt']]) {
  test(`ChainContextPos ${tag}: the rule matches and its record runs where HarfBuzz runs it`, () => {
    const want = expected(file);
    assert.deepEqual(want.map((e) => e.x), [0, 50, 0], `${file} is the +50 on b`);
    assert.deepEqual(xpl(tag), want.map((e) => e.x));
  });
}

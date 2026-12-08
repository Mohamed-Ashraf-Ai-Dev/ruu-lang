import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Context substitution (GSUB type 5) comes in three formats. The reader handled only the
// coverage-list form (format 3), which is the one Amiri uses, so a font that writes its contextual
// substitutions as glyph rules (format 1) or class rules (format 2) had them dropped silently: the
// text still shaped, just without the substitutions, and nothing said why.
//
// The fixtures (tools/make_contextsubst_fixture.py) each have one contextual lookup whose rule
// matches a followed by b and names a SingleSubst that turns b into b2, and the feature names only
// the contextual lookup. HarfBuzz's recorded answer for both is G 1:0,0 3:0,0 - a and b2 - so the
// glyph sequence is the proof that the rule matched and its record ran.
const root = new URL('..', import.meta.url).pathname;

function expected(name) {
  const txt = readFileSync(join(root, 'tests/arabic_hb', name), 'utf8').split('\n');
  const line = txt.find((l) => l.startsWith('G '));
  assert.ok(line, `no G line in ${name}`);
  return line.split(' ').slice(1).map((t) => Number(t.split(':')[0]));
}

function program(font) {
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
  cps.push(0x61); cps.push(0x62);                  // a b
  let sb = gsub::shape_arabic_buf(f.data, gs, gd, &f, cps, lang);
  var line = "";
  var k: uint64 = 0;
  while k < sb.g.len() { line = line + " " + to_string(sb.g[k]); k += 1; }
  print("glyphs" + line);
}
`;
}

const cache = new Map();
function run(font) {
  if (cache.has(font)) return cache.get(font);
  const d = mkdtempSync(join(tmpdir(), 'ruu-ctxsubst-'));
  try {
    for (const [src, dst] of [['compiler/stdruu/ttf.ruu', 'ttf.ruu'],
      ['compiler/stdruu/gsub.ruu', 'gsub.ruu'],
      ['engine/gpu/paths.ruu', 'paths.ruu'], ['engine/gpu/gfx.llvm.ruu', 'gfx.llvm.ruu'],
      [`tests/arabic_hb/${font}`, font]])
      copyFileSync(join(root, src), join(d, dst));
    writeFileSync(join(d, 'ruu.json'), JSON.stringify({ name: 'ctxsubst', version: '0.1.0', entry: 'prog.ruu' }));
    writeFileSync(join(d, 'prog.ruu'), program(font));
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', 'prog.ruu'], { cwd: d, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stderr);
    const lines = r.stdout.trim().split('\n').filter(Boolean);
    cache.set(font, lines);
    return lines;
  } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const fmt of [1, 2]) {
  test(`ContextSubst format ${fmt}: the rule matches and its record runs where HarfBuzz runs it`, () => {
    const want = expected(`contextsubst_fmt${fmt}_expected.txt`);
    assert.deepEqual(want, [1, 3], 'HarfBuzz substitutes b for b2 through the contextual rule');
    const got = run(`contextsubst_fmt${fmt}.ttf`).find((l) => l.startsWith('glyphs '))
      .split(' ').slice(1).map(Number);
    assert.deepEqual(got, want);
  });
}

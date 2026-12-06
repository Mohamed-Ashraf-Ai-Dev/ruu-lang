import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// CFF outlines: the device's CJK font is a CFF/OTTO face with no glyf at all, so a glyph comes out
// of a type-2 charstring, not out of glyf/loca. This fixture is a whole CFF/OTTO face built here
// byte by byte - a CFF table with two charstrings and one local subroutine, a format-12 cmap, and
// the OTTO wrapper tables - so the test says exactly what it means without needing a 19 MB font:
//
//   gid 0  endchar                      (an empty glyph: .notdef with no outline)
//   gid 1  0 0 rmoveto, three rlineto, then callsubr -107 for the fourth side, endchar
//   subr 0 0 -100 rlineto return        (bias 107 for a one-subr INDEX, so the operand is -107)
//
// At 1000 px per em with a 1000 unit em, a font unit is exactly one pixel, so the square's corners
// are the integers below and any wrong offset, bias, private DICT or subr INDEX moves them.

const dir = mkdtempSync(join(tmpdir(), 'ruu-cff-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const u16 = (n) => Buffer.from([(n >> 8) & 0xff, n & 0xff]);
const u32 = (n) => Buffer.from([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
const tag = (s) => Buffer.from(s, 'latin1');
const op = (n) => Buffer.from([n]);
const num32 = (v) => Buffer.concat([Buffer.from([29]), u32(v)]);   // fixed width keeps dict sizes known

// An INDEX as CFF defines it: count, offSize, count+1 offsets (1-based), then the data.
function index(items) {
  if (items.length === 0) return Buffer.from([0, 0, 0, 0]);
  const offSize = 2;
  const offs = [1];
  let total = 0;
  for (const it of items) { total += it.length; offs.push(total + 1); }
  return Buffer.concat([u16(items.length), Buffer.from([offSize]), ...offs.map(u16), ...items]);
}

function cffTable() {
  const header = Buffer.from([1, 0, 4, 1]);        // major, minor, hdrSize, offSize
  const name = index([Buffer.from('CffFixture', 'latin1')]);

  // gid 0: endchar. gid 1: a square whose last side is drawn by subr 0.
  const cs0 = Buffer.from([14]);
  const cs1 = Buffer.from([139, 139, 21,                  // 0 0 rmoveto
    239, 139, 5,                                          // 100 0 rlineto
    139, 239, 5,                                          // 0 100 rlineto
    28, 0xff, 0x9c, 139, 5,                               // -100 0 rlineto
    28, 0xff, 0x95, 10,                                   // -107 callsubr
    14]);                                                 // endchar
  const charstrings = index([cs0, cs1]);
  const subr0 = Buffer.from([139, 28, 0xff, 0x9c, 5, 11]); // 0 -100 rlineto return
  const subrs = index([subr0]);

  // Offsets are absolute in the CFF table, so lay the pieces out and fill them in.
  const topLen = 17;                                     // num32 + 17 + num32 + num32 + 18
  const topIdxLen = 2 + 1 + 2 * 2 + topLen;
  const csOff = header.length + name.length + topIdxLen + 4 + 4;   // + String INDEX + GSubr INDEX
  const privOff = csOff + charstrings.length;
  const priv = Buffer.concat([num32(privOff + 6 - privOff), op(19)]);   // Subrs, relative to the private DICT
  const top = Buffer.concat([num32(csOff), op(17), num32(priv.length), num32(privOff), op(18)]);
  const topIdx = index([top]);

  const buf = Buffer.concat([header, name, topIdx, index([]), index([]), charstrings, priv, subrs]);
  return { buf, csOff, privOff, gsubrsOff: header.length + name.length + topIdxLen + 4 };
}

// The OTTO wrapper: head/hhea/hmtx/maxp/cmap plus the CFF table, no glyf and no loca.
function face(cff) {
  const subs = [cmap12([[0x4e00, 0x4e00, 1]])];
  const cmap = Buffer.concat([u16(0), u16(1), u16(3), u16(10), u32(12), ...subs]);

  const head = Buffer.alloc(54);
  head.writeUInt16BE(1, 0);
  head.writeUInt32BE(0x5f0f3cf5, 12);
  head.writeUInt16BE(1000, 18);        // units per em
  head.writeInt16BE(0, 50);

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(1, 0);
  hhea.writeInt16BE(800, 4);
  hhea.writeInt16BE(-200, 6);
  hhea.writeUInt16BE(2, 34);

  const maxp = Buffer.concat([u32(0x00005000), u16(2)]);
  const hmtx = Buffer.alloc(8);
  hmtx.writeUInt16BE(1000, 0);
  hmtx.writeUInt16BE(1000, 4);

  const tables = [['CFF ', cff], ['cmap', cmap], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['maxp', maxp]];
  const dirSize = 12 + tables.length * 16;
  let at = dirSize;
  const offsets = tables.map(([n, b]) => { const o = at; at += b.length + ((4 - (b.length % 4)) % 4); return o; });
  const header = Buffer.concat([tag('OTTO'), u16(tables.length), u16(0), u16(0), u16(0)]);
  const directory = Buffer.concat(tables.map(([n, b], i) => Buffer.concat([tag(n), u32(0), u32(offsets[i]), u32(b.length)])));
  const body = Buffer.concat(tables.map(([n, b]) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])));
  return Buffer.concat([header, directory, body]);
}

function cmap12(groups) {
  const body = Buffer.concat([u16(12), u16(0), u32(0), u32(0), u32(groups.length),
    ...groups.map(([s, e, g]) => Buffer.concat([u32(s), u32(e), u32(g)]))]);
  body.writeUInt32BE(body.length, 4);
  return body;
}

const cff = cffTable();
const font = face(cff.buf);
const faceBase = 12 + 6 * 16;   // the OTTO directory, then the tables in order, CFF first
writeFileSync(join(dir, 'cff.ttf'), font);

copyFileSync(new URL('../compiler/stdruu/ttf.ruu', import.meta.url), join(dir, 'ttf.ruu'));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
writeFileSync(join(dir, 'ruu.json'), JSON.stringify({
  name: 'cff_fixture', version: '0.1.0', entry: 'prog.ruu',
  modules: [relative(dir, join(repoRoot, 'engine/gpu'))], dependencies: {},
}, null, 2) + '\n');

writeFileSync(join(dir, 'prog.ruu'), `import ttf;
import ttfpath;

fn pts(p: &paths::Path) -> string {
  var out = "";
  let n = p.xs.len() as int64;
  var i: int64 = 0;
  while i < n {
    if i > 0 { out = out + " "; }
    out = out + to_string(p.xs[i as uint64]) + "," + to_string(p.ys[i as uint64]);
    i += 1;
  }
  return out;
}

fn main() {
  match fs::read_bytes("cff.ttf") {
    Err(e) => { print("read error " + e.code); }
    Ok(b) => {
      let f = ttf::parse(b);
      print("face ok=" + to_string(f.ok) + " upe=" + to_string(f.upe) + " glyphs=" + to_string(f.num_glyphs) + " cff=" + to_string(f.cff > 0) + " glyf=" + to_string(f.glyf));
      let c = ttf::cff_parse(&f);
      print("cff ok=" + to_string(c.ok) + " nglyphs=" + to_string(c.nglyphs) + " cs=" + to_string(c.charstrings) + " gsubrs=" + to_string(c.gsubrs) + " fdarray=" + to_string(c.fdarray) + " fdselect=" + to_string(c.fdselect) + " priv=" + to_string(c.private_len));
      let gid = ttf::glyph_id(&f, 19968);
      print("cmap U4E00=" + to_string(gid));
      print("notdef ok=" + to_string(ttfpath::cff_glyph_ok(&f, &c, 0)) + " pts=" + pts(&ttfpath::glyph_path(&f, 0, 1000)));
      print("square ok=" + to_string(ttfpath::cff_glyph_ok(&f, &c, 1)) + " pts=" + pts(&ttfpath::glyph_path(&f, 1, 1000)));
      print("square@50 pts=" + pts(&ttfpath::glyph_path(&f, 1, 50)));
      print("oob ok=" + to_string(ttfpath::cff_glyph_ok(&f, &c, 5)) + " pts=" + pts(&ttfpath::glyph_path(&f, 5, 1000)));
    }
  }
}
`);

// At 1000 px per em and a 1000 unit em, a font unit is one pixel: 1/256 px units are font units
// times 256, and y is flipped because canvas y grows down.
const EXPECTED = [
  'face ok=true upe=1000 glyphs=2 cff=true glyf=0',
  `cff ok=true nglyphs=2 cs=${faceBase + cff.csOff} gsubrs=${faceBase + cff.gsubrsOff} fdarray=0 fdselect=0 priv=6`,
  'cmap U4E00=1',
  'notdef ok=true pts=',
  'square ok=true pts=0,0 25600,0 25600,-25600 0,-25600 0,0',
  'square@50 pts=0,0 1280,0 1280,-1280 0,-1280 0,0',
  'oob ok=false pts=',
];

test('the interpreter reads a CFF face and draws a charstring', () => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'run', 'prog.ruu'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});

const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(zig, ['cc', '-O2', '-c', join(repoRoot, 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return o;
}

test('the llvm backend draws the same charstring', { skip: !zig ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${shimLib()}`, `--out=${out}`], { encoding: 'utf8', cwd: dir, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED, 'llvm must agree with the interpreter line for line');
});

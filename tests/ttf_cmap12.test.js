import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

// A TrueType collection (TTC) and cmap format 12 are what reading the device's own CJK font needs:
// NotoSansCJK-Regular.ttc is eight faces in one file, and every one of them maps code points
// through a format-12 subtable because its code points do not fit in 16 bits.
//
// The fixture is built here byte by byte, so the test says exactly what it means: two faces, the
// first with a format-4 and a format-12 subtable, the second (CJK-style) with format 12 only.
// Nothing here depends on a font being installed on the machine.

const dir = mkdtempSync(join(tmpdir(), 'ruu-ttc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const u16 = (n) => Buffer.from([(n >> 8) & 0xff, n & 0xff]);
const u32 = (n) => Buffer.from([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
const tag = (s) => Buffer.from(s, 'latin1');

function cmap4(groups) {
  // One segment per group plus the 0xFFFF terminator. groups: [[start, end, startGlyph]]
  const segs = groups.map(([s, e, g]) => [s, e, (g - s) & 0xffff]).concat([[0xffff, 0xffff, 1]]);
  const n = segs.length;
  const end = Buffer.concat(segs.map(([s, e]) => u16(e)));
  const start = Buffer.concat(segs.map(([s, e]) => u16(s)));
  const delta = Buffer.concat(segs.map(([s, e, d]) => u16(d)));
  const ro = Buffer.concat(segs.map(() => u16(0)));
  const body = Buffer.concat([u16(4), u16(0), u16(0), u16(n * 2), u16(0), u16(0), u16(0),
    end, u16(0), start, delta, ro]);
  body.writeUInt16BE(body.length, 2);
  return body;
}

// The other half of format 4: segments that carry an explicit glyphIdArray instead of a delta,
// and segments that carry both. Real fonts need it (a CJK font's segments are delta = glyph -
// codepoint, which is negative, and glyphIdArray + delta can land below zero), and a negative
// glyph id is an index no table has.
function cmap4x(segs) {
  const all = segs.concat([{ start: 0xffff, end: 0xffff, delta: 1 }]);
  const seg = all.length;
  let cum = 0;
  const ro = all.map((sg, i) => {
    if (!sg.glyphs) return 0;
    const v = 2 * seg + 2 * cum - 2 * i;   // bytes from idRangeOffset[i] to this segment's first glyph
    cum += sg.glyphs.length;
    return v;
  });
  const glyphs = Buffer.concat(all.flatMap((sg) => (sg.glyphs || []).map(u16)));
  const body = Buffer.concat([u16(4), u16(0), u16(0), u16(seg * 2), u16(0), u16(0), u16(0),
    Buffer.concat(all.map((sg) => u16(sg.end))), u16(0),
    Buffer.concat(all.map((sg) => u16(sg.start))),
    Buffer.concat(all.map((sg) => u16(sg.delta & 0xffff))),
    Buffer.concat(ro.map(u16)), glyphs]);
  body.writeUInt16BE(body.length, 2);
  return body;
}

function cmap12(groups) {
  const body = Buffer.concat([u16(12), u16(0), u32(0), u32(0), u32(groups.length),
    ...groups.map(([s, e, g]) => Buffer.concat([u32(s), u32(e), u32(g)]))]);
  body.writeUInt32BE(body.length, 4);
  return body;
}

// A whole face laid out at `base`: the table directory, then the tables. Table offsets in the
// directory are absolute from the start of the file, which is what a collection relies on.
function face(base, { upe, numGlyphs, fmt4, fmt12, cff }) {
  const subs = [];
  if (fmt4) subs.push([3, 1, Array.isArray(fmt4) ? cmap4x(fmt4) : cmap4(fmt4)]);
  if (fmt12) subs.push([3, 10, cmap12(fmt12)]);
  const cmapHead = Buffer.concat([u16(0), u16(subs.length),
    ...subs.map(([p, e, b], i) => Buffer.concat([u16(p), u16(e), u32(4 + subs.length * 8 + subs.slice(0, i).reduce((a, s) => a + s[2].length, 0))]))]);
  const cmap = Buffer.concat([cmapHead, ...subs.map((s) => s[2])]);

  const head = Buffer.alloc(54);
  head.writeUInt16BE(1, 0);           // version
  head.writeUInt32BE(0x5f0f3cf5, 12); // magic
  head.writeUInt16BE(upe, 18);
  head.writeInt16BE(0, 50);           // indexToLocFormat: short

  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(1, 0);
  hhea.writeInt16BE(800, 4);          // ascender
  hhea.writeInt16BE(-200, 6);         // descender
  hhea.writeInt16BE(0, 8);            // line gap
  hhea.writeUInt16BE(numGlyphs, 34);  // numberOfHMetrics

  const maxp = Buffer.concat([u32(0x00010000), u16(numGlyphs)]);
  const hmtx = Buffer.alloc(4 * numGlyphs);
  for (let i = 0; i < numGlyphs; i++) hmtx.writeUInt16BE(500 + i, i * 4);
  const loca = Buffer.alloc((numGlyphs + 1) * 2);
  const glyf = Buffer.alloc(32);

  // A CFF face is the shape the device's CJK collection has: OTTO, a CFF table, no glyf and no loca.
  const tables = cff
    ? [['CFF ', Buffer.alloc(cff)], ['cmap', cmap], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['maxp', maxp]]
    : [['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea],
      ['hmtx', hmtx], ['loca', loca], ['maxp', maxp]];
  const dirSize = 12 + tables.length * 16;
  let at = base + dirSize;
  const offsets = tables.map(([n, b]) => { const o = at; at += b.length + ((4 - (b.length % 4)) % 4); return o; });
  const header = Buffer.concat([cff ? tag('OTTO') : u32(0x00010000), u16(tables.length), u16(0), u16(0), u16(0)]);
  const dir = Buffer.concat(tables.map(([n, b], i) => Buffer.concat([tag(n), u32(0), u32(offsets[i]), u32(b.length)])));
  const body = Buffer.concat(tables.map(([n, b]) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])));
  return Buffer.concat([header, dir, body]);
}

const FACE0 = { upe: 1000, numGlyphs: 4, fmt4: [[0x41, 0x41, 1]], fmt12: [[0x41, 0x41, 1], [0x4e00, 0x4e10, 2], [0x1f600, 0x1f600, 3]] };
// Format 4 with glyph arrays: U+0041 -> 5 through the array, U+0060 -> array 104 + delta -200, which
// is -96 before the wrap and 65440 after it. Format 12 answers U+4E00, which no segment covers.
const FACE1 = {
  upe: 2048, numGlyphs: 8,
  fmt4: [{ start: 0x41, end: 0x41, delta: 0, glyphs: [5] }, { start: 0x60, end: 0x60, delta: -200, glyphs: [104] }],
  fmt12: [[0x41, 0x41, 5], [0x4e00, 0x4e00, 6]],
};
// The device's CJK shape: CFF outlines, no glyf, no loca, a format-12 cmap only.
const FACE2 = { upe: 1000, numGlyphs: 32, fmt12: [[0x4e00, 0x4e0f, 6]], cff: 64 };

// The collection: header, then face 0, face 1, face 2.
const headSize = 12 + 3 * 4;
const f0 = face(headSize, FACE0);
const f1 = face(headSize + f0.length, FACE1);
const f2Base = headSize + f0.length + f1.length;
const f2 = face(f2Base, FACE2);
const cffOff = f2Base + 12 + 6 * 16;   // CFF is the first table of that face's directory
const coll = Buffer.concat([tag('ttcf'), u32(0x00010000), u32(3), u32(headSize), u32(headSize + f0.length), u32(f2Base), f0, f1, f2]);
writeFileSync(join(dir, 'coll.ttc'), coll);
writeFileSync(join(dir, 'plain.ttf'), face(0, FACE0));

copyFileSync(new URL('../compiler/stdruu/ttf.ruu', import.meta.url), join(dir, 'ttf.ruu'));
// ttf.ruu imports paths, which lives in engine/gpu next to gfx; the fixture project points there
// the same way examples/kit-demo's ruu.json does, so the test reads the one real copy of both.
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
writeFileSync(join(dir, 'ruu.json'), JSON.stringify({
  name: 'ttc_fixture', version: '0.1.0', entry: 'prog.ruu',
  modules: [relative(dir, join(repoRoot, 'engine/gpu'))], dependencies: {},
}, null, 2) + '\n');
writeFileSync(join(dir, 'prog.ruu'), `import ttf;

fn gid(f: &ttf::Font, cp: int64) -> string { return to_string(ttf::glyph_id(f, cp)); }

fn main() {
  match fs::read_bytes("coll.ttc") {
    Err(e) => { print("read error " + e.code); }
    Ok(b) => {
      print("faces=" + to_string(ttf::ttc_faces(b)));
      print("off0=" + to_string(ttf::ttc_face_offset(b, 0)));
      print("off1=" + to_string(ttf::ttc_face_offset(b, 1)));
      print("off2=" + to_string(ttf::ttc_face_offset(b, 2)));
      print("off3=" + to_string(ttf::ttc_face_offset(b, 3)));
      let f = ttf::parse_face(b, 0);
      print("f0 upe=" + to_string(f.upe) + " glyphs=" + to_string(f.num_glyphs) + " ok=" + to_string(f.ok) + " face=" + to_string(f.face));
      print("f0 A=" + gid(&f, 65) + " U4E00=" + gid(&f, 19968) + " U4E10=" + gid(&f, 19984) + " U1F600=" + gid(&f, 128512) + " U9999=" + gid(&f, 39321));
      let s = ttf::parse_face(b, 1);
      print("f1 upe=" + to_string(s.upe) + " glyphs=" + to_string(s.num_glyphs) + " ok=" + to_string(s.ok) + " face=" + to_string(s.face));
      print("f1 A=" + gid(&s, 65) + " neg=" + gid(&s, 96) + " U4E00=" + gid(&s, 19968) + " U1F600=" + gid(&s, 128512));
      let c = ttf::parse_face(b, 2);
      print("f2 upe=" + to_string(c.upe) + " glyphs=" + to_string(c.num_glyphs) + " ok=" + to_string(c.ok) + " face=" + to_string(c.face) + " cff=" + to_string(c.cff) + " cmap12=" + to_string(c.cmap12 > 0));
      print("f2 U4E00=" + gid(&c, 19968) + " U4E0F=" + gid(&c, 19983) + " A=" + gid(&c, 65));
      let bad = ttf::parse_face(b, 7);
      print("bad ok=" + to_string(bad.ok) + " upe=" + to_string(bad.upe));
    }
  }
  match fs::read_bytes("plain.ttf") {
    Err(e) => { print("plain read error " + e.code); }
    Ok(b) => {
      let f = ttf::parse(b);
      print("plain faces=" + to_string(ttf::ttc_faces(b)) + " upe=" + to_string(f.upe) + " face=" + to_string(f.face) + " A=" + gid(&f, 65) + " U4E00=" + gid(&f, 19968) + " U1F600=" + gid(&f, 128512));
    }
  }
}
`);

const EXPECTED = [
  'faces=3',
  `off0=${headSize}`,
  `off1=${headSize + f0.length}`,
  `off2=${f2Base}`,
  `off3=-1`,
  `f0 upe=1000 glyphs=4 ok=true face=${headSize}`,
  'f0 A=1 U4E00=2 U4E10=18 U1F600=3 U9999=0',
  `f1 upe=2048 glyphs=8 ok=true face=${headSize + f0.length}`,
  'f1 A=5 neg=65440 U4E00=6 U1F600=0',
  `f2 upe=1000 glyphs=32 ok=false face=${f2Base} cff=${cffOff} cmap12=true`,
  'f2 U4E00=6 U4E0F=21 A=0',
  'bad ok=false upe=0',
  'plain faces=0 upe=1000 face=0 A=1 U4E00=2 U1F600=3',
];

test('the interpreter reads a collection, its face offsets and cmap format 12', () => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'run', 'prog.ruu'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});

const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

// ttf.ruu imports paths, which is a canvas module, so the native build links the host shim the
// same way every other canvas test does: the exported library when there is one, else fb/shim_env.c
// compiled with the same zig the llvm backend uses.
function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(zig, ['cc', '-O2', '-c', join(repoRoot, 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return o;
}

test('the llvm backend reads the same collection', { skip: !zig ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', 'prog.ruu', '--backend=llvm', `--link=${shimLib()}`, `--out=${out}`], { encoding: 'utf8', cwd: dir, timeout: 180000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: dir, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED, 'llvm must agree with the interpreter line for line');
});

// One copy, in compiler/stdruu: the shape family was four identical copies of every module, which
// is how a fix lands in one of four places. This test used to assert the four were byte-identical;
// now it asserts there is one, because a second copy reappearing is the failure it was written for.
test('ttf.ruu has exactly one copy, in compiler/stdruu', () => {
  assert.ok(existsSync(new URL('../compiler/stdruu/ttf.ruu', import.meta.url)), 'compiler/stdruu/ttf.ruu is the one copy');
  for (const gone of ['examples/kit-demo/ttf.ruu', 'examples/kit-demo-ar/ttf.ruu', 'examples/demo/kitweb/ttf.ruu',
    'engine/gpu/android/ttf.ruu']) {
    assert.equal(existsSync(new URL(`../${gone}`, import.meta.url)), false, `${gone} must not exist: one copy, in compiler/stdruu`);
  }
});

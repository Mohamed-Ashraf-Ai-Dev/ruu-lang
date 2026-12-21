import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostShim } from './_shim.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

// THE ATLAS IS THE WORST OF THE FOUR CALLERS, AND THIS IS THE ONLY TEST THAT WATCHES IT.
//
// shapedraw::face_id interns ttf::face_identity into a small ordinal and mask_key packs that
// ordinal into the top bits of every glyph-mask key. Two faces that share an identity therefore
// share ATLAS SLOTS, and the second face's glyphs are drawn from the first face's masks. Nothing
// about that looks like a cache failure: it is a glyph in the wrong shape on screen, which reads
// as a rendering bug and sends whoever sees it into the rasteriser. fontdraw_atlas and
// fontdraw_cache cannot catch it, because a wrong-face glyph is perfectly consistent with itself.
//
// The proof is two faces that differ only in head.unitsPerEm, so they have the same length and the
// same four header bytes - exactly the pair the old key could not tell apart - drawn through the
// mask cache in one process. On the old key both faces report the same identity, the same ordinal,
// the same mask key and the SAME PIXELS: measured on a scratch tree with the old formula restored,
// both rows read id=1371864094867584 ord=1 key=281655367041024 ink=2135667976. On the fixed key the
// second row reads id=1873677200 ord=2 key=563130343751680 ink=3337285475.
//
// The ink checksums are asserted to differ AND to be non-zero, because two blank canvases would
// differ from nothing and prove nothing.
const root = process.cwd();
const RUU = join(root, 'bin', 'ruu.js');
const FONT = 'examples/kit-demo-ar/amiri_subset.ttf';
const zig = llvmInternals.findZig();
const shim = hostShim();
const opts = { skip: (!zig && 'Zig unavailable') || (!shim && 'no zig to build fb/shim_env.c') };
// Inside the repo: the sandboxed program is given the tree it runs in and refuses anything outside.
const dir = mkdtempSync(join(root, 'tests', 'face_atlas', 'run-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function tables(buf) {
  const n = buf.readUInt16BE(4);
  const out = {};
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    out[buf.toString('latin1', o, o + 4)] = { offset: buf.readUInt32BE(o + 8), length: buf.readUInt32BE(o + 12) };
  }
  return out;
}

function tableChecksum(buf, offset, length) {
  let sum = 0;
  for (let i = 0; i < length; i += 4) {
    let w = 0;
    for (let k = 0; k < 4; k++) w = (w << 8) | (i + k < length ? buf[offset + i + k] : 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

// One font and one variant of it: head.unitsPerEm doubled, head's directory checksum recomputed so
// the file stays consistent. Same length, same four header bytes, different glyphs.
function variant() {
  const buf = Buffer.from(readFileSync(FONT));
  const head = tables(buf).head;
  const upeAt = head.offset + 18;
  const upe = buf.readUInt16BE(upeAt);
  buf.writeUInt16BE(upe * 2, upeAt);
  const adjust = buf.readUInt32BE(head.offset + 8);
  buf.writeUInt32BE(0, head.offset + 8);
  const sum = tableChecksum(buf, head.offset, head.length);
  buf.writeUInt32BE(adjust, head.offset + 8);
  const recAt = [...Array(buf.readUInt16BE(4)).keys()]
    .map((i) => 12 + i * 16)
    .find((o) => buf.toString('latin1', o, o + 4) === 'head');
  buf.writeUInt32BE(sum, recAt + 4);
  const path = join(dir, 'upe-doubled.ttf');
  writeFileSync(path, buf);
  return { path, upe, upe2: upe * 2 };
}

function build() {
  const out = join(dir, 'probe');
  const b = spawnSync(process.execPath, [RUU, 'build', 'tests/face_atlas/probe.ruu', '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    '--cap=env', `--link=${shim}`, `--out=${out}`], {
    encoding: 'utf8', cwd: root, timeout: 280000, env: { ...process.env, RUU_ZIG: zig },
  });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  return join(out, 'program');
}

test('two faces of the same length and header get different atlas slots and different pixels', opts, () => {
  const v = variant();
  const a = readFileSync(FONT);
  const b = readFileSync(v.path);
  assert.equal(b.length, a.length, 'the variant is the same length as the font');
  assert.equal(Buffer.compare(a.subarray(4, 8), b.subarray(4, 8)), 0, 'and has the same four header bytes');
  assert.notEqual(v.upe, v.upe2, 'the variant really is a different face');

  const program = build();
  const r = spawnSync(program, [], {
    encoding: 'utf8', cwd: root, timeout: 120000,
    env: { ...process.env, FACE_A: FONT, FACE_B: v.path },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = [...r.stdout.matchAll(/^row tag=(\w) id=(-?\d+) ord=(-?\d+) key=(-?\d+) ink=(-?\d+)$/gm)]
    .map((m) => ({ tag: m[1], id: Number(m[2]), ord: Number(m[3]), key: Number(m[4]), ink: Number(m[5]) }));
  assert.equal(rows.length, 2, r.stdout);
  const [A, B] = rows;

  assert.notEqual(A.id, B.id, `the two faces have different identities: ${A.id} against ${B.id}`);
  assert.notEqual(A.ord, B.ord, `and different atlas ordinals: ${A.ord} against ${B.ord}`);
  assert.notEqual(A.key, B.key, `so they cannot share a glyph-mask key: both ${A.key}`);
  // The observable: the same string drawn through the same cache, and the pixels differ.
  assert.ok(A.ink > 0 && B.ink > 0, `both faces drew something: ${A.ink} and ${B.ink}`);
  assert.notEqual(A.ink, B.ink,
    `the second face drew its own glyphs rather than the first face's masks: both ${A.ink}`);
});

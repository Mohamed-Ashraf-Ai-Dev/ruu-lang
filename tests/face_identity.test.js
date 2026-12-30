import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The width memo must key on the face, and "the face" cannot be a length.
//
// shape::measure_ltr keeps a width per (face, px, string) and identifies the face with
// ttf::face_identity, which used to fold in the file length and the first four bytes of the sfnt
// directory. Those four bytes are numTables and searchRange: two faces of the same shape have the
// same length and the same header, and the second one measured in a process was answered with the
// first one's width. Measured on main with two 732-byte fixtures: 23296 fp where the face's own
// width is 0, and the answer depended on the order they were measured in.
//
// The proof here is one font and one variant of it: the same bytes with head.unitsPerEm doubled.
// Same length, same header, different widths - so a cache that answers the second face with the
// first one's number is visible as a difference between the two orders.
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const FONT = 'examples/kit-demo-ar/amiri_subset.ttf';
// Inside the repo, not the system temp dir: the sandboxed program is given the tree it runs in.
const dir = mkdtempSync(join(process.cwd(), 'tests', 'face_identity', 'run-'));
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

// A valid variant, not a patched file: the table's own checksum in the directory is recomputed after
// the edit. A face's identity is what its directory says its tables are, so an edit that leaves the
// checksum stale is an inconsistent file rather than a different face.
function tableChecksum(buf, offset, length) {
  let sum = 0;
  for (let i = 0; i < length; i += 4) {
    let w = 0;
    for (let k = 0; k < 4; k++) w = (w << 8) | (i + k < length ? buf[offset + i + k] : 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

function variant() {
  const buf = Buffer.from(readFileSync(FONT));
  const head = tables(buf).head;
  const upeAt = head.offset + 18;
  const upe = buf.readUInt16BE(upeAt);
  buf.writeUInt16BE(upe * 2, upeAt);
  // head's checksum is computed with checkSumAdjustment taken as zero, then written into the
  // directory record for head (tag at record start, checksum at record + 4).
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
  return { path, upe, upe2: upe * 2, bytes: buf.length };
}

function run(a, b, order) {
  const r = spawnSync(process.execPath, [RUU, 'run', 'tests/face_identity/probe.ruu',
    '--cap=env', '--module-root=compiler/stdruu'],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, FACE_A: a, FACE_B: b, FACE_ORDER: order } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = [...r.stdout.matchAll(/^face path=(\S+) id=(-?\d+) upe=(\d+)$/gm)]
    .map((m) => ({ path: m[1], id: Number(m[2]), upe: Number(m[3]) }));
  const line = /^order (\w+) a=(-?\d+) b=(-?\d+)$/m.exec(r.stdout);
  assert.ok(line, `the probe printed its result: ${r.stdout}`);
  return { rows, a: Number(line[2]), b: Number(line[3]), out: r.stdout };
}

test('two faces of the same length and header get different identities', () => {
  const v = variant();
  const same = Buffer.compare(readFileSync(FONT).subarray(4, 8), readFileSync(v.path).subarray(4, 8)) === 0;
  assert.ok(same, 'the variant has the same four header bytes as the font it came from');
  assert.equal(readFileSync(v.path).length, readFileSync(FONT).length, 'the variant is the same length');
  const r = run(FONT, v.path, 'ab');
  assert.equal(r.rows.length, 2, r.out);
  assert.notEqual(r.rows[0].upe, r.rows[1].upe, 'the variant really is a different face: ' + r.out);
  assert.notEqual(r.rows[0].id, r.rows[1].id,
    `the two faces have different identities: ${r.rows[0].id} against ${r.rows[1].id}`);
});

test('each face measures its own width whichever order they are measured in', () => {
  const v = variant();
  const ab = run(FONT, v.path, 'ab');
  const ba = run(v.path, FONT, 'ba');
  // Different faces really do measure differently, so the equality below is not trivially true.
  assert.notEqual(ab.a, ab.b, `the doubled face measures wider: ${ab.out}`);
  // Each face is measured in both positions: in "ab" the font is a and the variant is b, in "ba" it
  // is the other way round, so the same face is compared with itself rather than a with a.
  assert.equal(ab.a, ba.b, `the font measures the same width in both orders: ${ab.out} / ${ba.out}`);
  assert.equal(ab.b, ba.a, `the variant measures the same width in both orders: ${ab.out} / ${ba.out}`);
});

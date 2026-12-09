// The per-font cache key must tell apart two faces that a weaker key cannot.
//
// tests/kit/face_identity.ruu holds four 86-byte sfnt buffers of the same length, table count and
// search range. A and B differ only in head.checkSumAdjustment; C and D differ only in one table
// record's checksum. Each pair is a way for two different fonts to look the same to a key that reads
// only one of the two signals, and each is printed beside what the old key said about it.
//
// This test fails on the old key, which read only the file length and the numTables/searchRange words:
// all four buffers printed the same value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/face_identity.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;

function fields(line) {
  const out = {};
  for (const part of line.split('|').slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function parse(out) {
  const lines = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i > 0) lines[line.slice(0, i)] = fields(line);
  }
  for (const k of ['len', 'cs', 'dir', 'stable']) assert.ok(lines[k], `missing the ${k} line in:\n${out}`);
  return lines;
}

test('face identity: same length, different content, different key', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${fonts}`, `--module-root=${gpu}`],
    { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = String(r.stdout);
  const l = parse(out);
  assert.equal(l.len.a, l.len.b, out);
  assert.equal(l.len.a, l.len.c, out);
  assert.equal(l.len.a, l.len.d, out);
  assert.equal(l.cs.old_a, l.cs.old_b, `the old key was expected to be blind here: ${out}`);
  assert.notEqual(l.cs.new_a, l.cs.new_b, `face_identity is blind to head.checkSumAdjustment: ${out}`);
  assert.notEqual(l.cs.ident_a, l.cs.ident_b, `content_identity is blind to head.checkSumAdjustment: ${out}`);
  assert.equal(l.dir.old_c, l.dir.old_d, `the old key was expected to be blind here: ${out}`);
  assert.notEqual(l.dir.new_c, l.dir.new_d, `face_identity is blind to the table directory: ${out}`);
  assert.notEqual(l.dir.ident_c, l.dir.ident_d, `content_identity is blind to the table directory: ${out}`);
  assert.equal(l.stable.new_a2, l.cs.new_a, `the same bytes gave two different keys: ${out}`);
});

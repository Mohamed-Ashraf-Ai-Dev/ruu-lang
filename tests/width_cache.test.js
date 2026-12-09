// The shaped-width cache in kittext must answer with the shaper's number, and must not grow.
//
// The fixture measures one string twice, then the same string at another size, then with another
// face, then a right-to-left string, and prints each width beside the shaper's own number computed
// in the same program without the cache. Then it measures 600 distinct strings and prints how many
// slots the table holds and how many it filled.
//
// The assertions are the contract, in this order:
//   second measure is a hit and the table did not grow;
//   a size change and a face change are misses, and each width equals its oracle;
//   after 600 distinct strings the table is still bounded by its slot count;
//   the first string measured again still equals its oracle, whether that was a hit or a miss.
// A cache that returned a stale width fails on the oracle comparison; a cache that was removed fails
// to compile, because the fixture asks it how many hits and slots it has.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/width_cache.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-width-cache-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function fields(line) {
  const out = {};
  for (const part of line.split('|').slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function check(out) {
  const lines = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i > 0) lines[line.slice(0, i)] = fields(line);
  }
  for (const k of ['cache', 'first', 'second', 'px', 'face', 'rtl', 'bound', 'evict']) {
    assert.ok(lines[k], `missing the ${k} line in:\n${out}`);
  }
  // A fixed table, and the slot count is the bound every other line is judged against.
  assert.equal(lines.cache.slots, '512', out);
  // The first measure misses and shapes; the second is the same string and must hit, and a hit must
  // not add a slot.
  assert.equal(lines.first.hits, '0', out);
  assert.equal(lines.first.w, lines.first.oracle, out);
  assert.equal(lines.second.hits, '1', out);
  assert.equal(lines.second.w, lines.second.oracle, out);
  assert.equal(lines.second.len, lines.first.len, out);
  // A different size is a different key: a miss, a different width, and the shaper agrees.
  assert.equal(lines.px.hits, '1', out);
  assert.notEqual(lines.px.w, lines.first.w, out);
  assert.equal(lines.px.w, lines.px.oracle, out);
  // A different face is a different key: the cache must not hand back the other face's width.
  assert.equal(lines.face.hits, '1', out);
  assert.notEqual(lines.face.w, lines.first.w, out);
  assert.equal(lines.face.w, lines.face.oracle, out);
  // Right to left goes through the other shaper.
  assert.equal(lines.rtl.w, lines.rtl.oracle, out);
  // 600 distinct strings, 512 slots: bounded by the table, not by how many strings were measured.
  assert.equal(lines.bound.slots, '512', out);
  assert.equal(lines.bound.measured, '600', out);
  assert.ok(Number(lines.bound.len) <= Number(lines.bound.slots), out);
  assert.ok(Number(lines.bound.len) < 600, out);
  // The first string again after the flood: still the shaper's number.
  assert.equal(lines.evict.w, lines.evict.oracle, out);
}

test('width cache: hits, misses and the bound, on the interpreter', () => {
  const r = spawnSync('node', [ruu, 'run', src, `--module-root=${fonts}`, `--module-root=${gpu}`],
    { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  check(String(r.stdout));
});

test('width cache: js backend agrees', () => {
  const out = join(dir, 'js');
  const b = spawnSync('node', [ruu, 'build', src, '--backend=js', `--out=${out}`,
    `--module-root=${fonts}`, `--module-root=${gpu}`], { encoding: 'utf8', timeout: 180000 });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync('node', [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 180000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  check(String(r.stdout));
});

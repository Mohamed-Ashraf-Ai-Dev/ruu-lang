// The width cache is a 512-slot direct-mapped table, so unrelated strings share a slot all the time.
// This is the collision that table actually produces, and the hit test must reject it.
//
// A pair that agrees on both FNV folds is a 64-bit collision on two independent seeds: it cannot be
// constructed at any sane cost, and the design answers it by arithmetic rather than by a test. The
// slot index, though, is a modulus over the folded key, so collisions there are constant. The proof
// used here needs no access to the slot index and no copy of the fold: measure A, measure B, measure
// A again. A hit means B went elsewhere; a miss means B overwrote A's slot, so the two collided.
// The fourth measure then has to hit, so the zero is not a counter that never counts.
//
// The colliding pair is found by the fixture at run time, so this does not depend on the slot count,
// the hash or the font staying what they are today.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/slot_collision.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-slot-collision-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function fields(line) {
  const out = {};
  for (const part of line.split('|').slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function lines(out) {
  const got = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i > 0) got[line.slice(0, i)] = fields(line);
  }
  return got;
}

function run(backend) {
  const args = ['run', src, '--module-root=' + fonts, '--module-root=' + gpu];
  let r;
  if (backend === 'interp') {
    r = spawnSync(process.execPath, [ruu, ...args], { encoding: 'utf8' });
  } else {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`,
      '--module-root=' + fonts, '--module-root=' + gpu], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
    r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  }
  assert.equal(r.status, 0, `${backend} run: ${r.stdout}${r.stderr}`);
  return lines(r.stdout);
}

for (const backend of ['interp', 'js']) {
  test(`width cache rejects a slot collision instead of returning the other string's width (${backend})`, { timeout: 900000 }, () => {
    const got = run(backend);
    for (const k of ['a', 'search', 'r1', 'r2', 'r3', 'r4']) assert.ok(got[k], `missing the ${k} line in ${backend}:\n${JSON.stringify(got)}`);
    // A misses and shapes its own width.
    assert.equal(got.a.hits, '0', `${backend}: first measure is a miss`);
    assert.equal(got.a.w, got.a.oracle, `${backend}: first measure equals the shaper`);
    // A collision was found, and the two strings have different widths - a stale hit would show.
    assert.notEqual(got.search.found, '', `${backend}: the fixture found a string that takes A's slot`);
    assert.equal(got.search.w, got.search.oracle, `${backend}: the colliding string's width is its own`);
    assert.notEqual(got.search.w, got.search.oracle_a, `${backend}: the two widths differ, so a stale hit would be visible`);
    // From an empty table, in order: A misses, B misses with its own width, and A misses again -
    // which is the collision, because A was resident a moment ago and only an eviction explains it.
    assert.equal(got.r1.hits, '0', `${backend}: A misses from an empty table`);
    assert.equal(got.r2.hits, '0', `${backend}: B is not served from A's slot`);
    assert.equal(got.r2.w, got.r2.oracle, `${backend}: B returns its own shaped width, not A's`);
    assert.equal(got.r3.hits, '0', `${backend}: A misses again, so B took its slot`);
    assert.equal(got.r3.w, got.r3.oracle, `${backend}: and A still returns its own width`);
    assert.equal(got.r4.hits, '1', `${backend}: the counter does count hits`);
  });
}

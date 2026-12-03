import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The collection natives live in std/string.js for the interpreter and in the js backend's
// runtime for compiled programs. This runs one program through both and demands the same
// bytes, including the error codes a bad argument comes back with.
const dir = mkdtempSync(join(tmpdir(), 'ruu-coll-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'collections_natives.ruu');

function runBoth() {
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', program], { encoding: 'utf8' });
  const out = join(dir, 'build');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', program, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  return { interp, js };
}

test('every collection native gives the same answer on both backends', () => {
  const { interp, js } = runBoth();
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines[0], '4 false', 'len and is_empty');
  assert.equal(lines[2], 'std::out_of_range index 9 is out of range for length 4', 'get explains an index past the end');
  assert.equal(lines[4], '[1, 2, 3, 3]', 'sort_int sorts a copy');
  assert.equal(lines[5], '[1, 2, 3]', 'unique_int sorts and drops duplicates');
  assert.equal(lines[10], '1 3 2', 'min_int, max_int, count_int');
  assert.equal(lines[12], '[apple, pear]', 'unique_string');
  assert.equal(lines[14], '[1.25, 2.50]', 'sort_decimal orders by value');
  assert.equal(lines[15], '2 20 -1', 'map_len, map_get, and a miss');
  assert.equal(lines[16], 'true [a, b] [1, 20]', 'map_has, map_keys, map_values stay sorted by key');
  assert.equal(lines[18], 'Map { keys: [a, b, c], values: [1, 22, 3] }', 'map_merge: the right map wins on a shared key');
  assert.equal(lines[19], '2 true [a, z]', 'set_len, set_has, set_items stay sorted');
  assert.equal(lines[21], 'StrSet { items: [a, m, z] } StrSet { items: [a] } StrSet { items: [z] } false', 'union, intersect, difference, is_subset');
});

test('the standard library and the backend runtime agree native by native', () => {
  // A missing native in either place shows up as a different line count.
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines.length, 22);
});

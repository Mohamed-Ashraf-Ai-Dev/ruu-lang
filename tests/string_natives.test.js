import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The string natives live in std/string.js for the interpreter and in the js backend's
// runtime for compiled programs. This runs one program through both and demands the same
// bytes, including the error codes a bad argument comes back with.
const dir = mkdtempSync(join(tmpdir(), 'ruu-str-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'string_natives.ruu');

function runBoth() {
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', program], { encoding: 'utf8' });
  const out = join(dir, 'build');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', program, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  return { interp, js };
}

test('every string native gives the same answer on both backends', () => {
  const { interp, js } = runBoth();
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines[0], 'HI THERE', 'to_upper');
  assert.equal(lines[5], 'a+b-c', 'replace replaces once');
  assert.equal(lines[6], 'a+b+c', 'replace_all replaces every one');
  assert.equal(lines[9], 'true true true', 'contains, starts_with, ends_with');
  assert.equal(lines[13], '5 6 true', 'char_len counts code points, byte_len counts UTF-8 bytes');
  assert.equal(lines[14], '007 7..', 'pad_left and pad_right');
  assert.equal(lines[15], '00042 -007', 'format_int keeps the sign inside the width');
  assert.equal(lines[17], '3 a+b+c', 'split and join round trip');
  assert.equal(lines[20], 'el', 'slice is half-open and counts code points');
  assert.equal(lines[22], 'std::bad_number "nope" is not an integer', 'parse_int explains itself');
  assert.equal(lines[24], 'std::overflow', 'parse_int refuses a number too big for int64');
  assert.equal(lines[25], 'std::out_of_range start 2 is after end 1', 'slice refuses a reversed range');
});

test('the standard library and the backend runtime agree native by native', () => {
  // A missing native in either place shows up as a different line count.
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines.length, 27);
});

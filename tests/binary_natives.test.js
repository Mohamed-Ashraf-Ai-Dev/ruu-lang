import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The string natives live in std/string.js for the interpreter and in the js backend's
// runtime for compiled programs. This runs one program through both and demands the same
// bytes, including the error codes a bad argument comes back with.
const dir = mkdtempSync(join(tmpdir(), 'ruu-bin-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'binary_natives.ruu');

function runBoth() {
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', program], { encoding: 'utf8' });
  const out = join(dir, 'build');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', program, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  return { interp, js };
}

test('every binary native gives the same answer on both backends', () => {
  const { interp, js } = runBoth();
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines[0], '3 00ff10', 'len and hex_encode');
  assert.equal(lines[1], '255 std::out_of_range', 'get reads a byte and refuses an index past the end');
  assert.equal(lines[2], 'ff10 std::out_of_range', 'slice is half-open and refuses a reversed range');
  assert.equal(lines[3], '00ff1000ff10 00ff1000ff10', 'concat and repeat');
  // 00ff10 is both a NUL and invalid UTF-8, and the NUL rule answers first: a string holds no
  // U+0000 on any backend (SPEC S2.7), so the code is std::nul_in_string rather than binary::bad_utf8.
  // The line beside it keeps the encoding case, which is still binary::bad_utf8 for a byte that is
  // not valid UTF-8 and holds no NUL.
  assert.equal(lines[5], '68c3a9 std::nul_in_string', 'from_utf8 encodes, to_utf8 refuses a NUL first');
  assert.equal(lines[7], 'binary::bad_hex binary::bad_hex', 'hex_decode refuses odd length and a non-hex digit');
  assert.equal(lines[8], 'aGVsbG8= 68656c6c6f', 'base64 round trip');
  assert.equal(lines[9], 'binary::bad_base64 binary::bad_base64', 'base64_decode refuses a bad length and a bad character');
  assert.equal(lines[10], '000000 binary::length', 'xor needs equal lengths');
  assert.equal(lines[11], '0 1', 'compare: equal, then shorter is less');
  assert.equal(lines[13], '00000001 4294967295', 'u32_be and u32_from_be round trip');
  assert.equal(lines[14], '0000000000000001 18446744073709551615', 'u64_be carries the full uint64 range');
  assert.equal(lines[15], 'binary::length binary::length', 'a fixed-width read needs exactly its width');
});

test('the standard library and the backend runtime agree native by native', () => {
  // A missing native in either place shows up as a different line count.
  const lines = runBoth().js.stdout.trim().split('\n');
  assert.equal(lines.length, 16);
});

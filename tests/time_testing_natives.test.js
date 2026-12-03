import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// std/time.js and std/testing.js run in the interpreter; the js backend has its own copy in
// compiler/backend/runtime.js. This drives one program through both and demands the same
// bytes, then the same trap for the one native that raises one.
const cli = join(process.cwd(), 'bin', 'ruu.js');
const timeFixture = join('tests', 'fixtures', 'time_testing_natives.ruu');
const trapFixture = join('tests', 'fixtures', 'testing_require_trap.ruu');

// The build output goes in a temporary directory, so a run leaves the tree alone.
const dir = mkdtempSync(join(tmpdir(), 'ruu-time-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let built = 0;
const outDir = (name) => join(dir, name + ++built);

function runBoth(file, out) {
  const opts = { encoding: 'utf8' };
  const interp = spawnSync(process.execPath, [cli, 'run', file], opts);
  const build = spawnSync(process.execPath, [cli, 'build', file, `--out=${out}`], opts);
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], opts);
  return { interp, js };
}

test('time and testing give the same answer on both backends', () => {
  const { interp, js } = runBoth(timeFixture, outDir('time'));
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const lines = runBoth(timeFixture, outDir('time2')).js.stdout.trim().split('\n');
  assert.equal(lines[0], '1970-01-01T00:00:00.000Z', 'the epoch, at a fixed width');
  assert.equal(lines[1], '1969-12-31T23:59:59.999Z', 'a millisecond before it');
  assert.equal(lines[2], '2025-11-28 09:00:00', 'date and time are UTC');
  assert.equal(lines[3], 'Nov Friday', 'month name and weekday');
  assert.equal(lines[4], 'Wednesday Thursday', 'the day before the epoch is a Wednesday');
  assert.equal(lines[5], '1764320400000', 'an instant with a Z');
  assert.equal(lines[6], '1764320400000', 'the same instant written with +02:00');
  assert.equal(lines[7], '1764288000000', 'a date alone is midnight UTC');
  assert.equal(lines[8], 'time::bad_format', 'a fraction finer than a millisecond is refused, not rounded');
  assert.equal(lines[9], 'time::bad_format', 'so is text that is not an instant');
  assert.equal(lines[10], 'time::bad_format', 'month 13');
  assert.equal(lines[11], 'time::bad_format', '29 February in a common year');
  assert.equal(lines[12], '750', 'diff_millis is a subtraction');
  assert.equal(lines[13], '500', 'add_millis takes a negative delta');
  assert.equal(lines[14], 'time::out_of_range', 'and refuses to leave the range the formats can write');
  assert.equal(lines[15], '1', 'days_between counts a whole day');
  assert.equal(lines[16], '0', 'and rounds a partial one down');
  assert.equal(lines[17], 'true false true', 'leap years');
  assert.equal(lines[18], '29 28', 'February in a leap year and in a common one');
  assert.equal(lines[19], 'time::out_of_range', 'month 13 has no day count');
  assert.equal(lines[20], '9999-12-31T23:59:59.999Z', 'the last instant the format can write');
  assert.equal(lines[21], 'true true', 'now_millis lands in this decade');
  assert.equal(lines[22], 'true', 'and round trips through parse_iso');
  assert.equal(lines[23], 'ok', 'a passing eq_int');
  assert.equal(lines[24], 'test::failed: one: expected 2, found 1', 'a failure names both values');
  assert.equal(lines[25], 'test::failed: text: expected "b", found "a"', 'strings are quoted');
  assert.equal(lines[26], 'test::failed', 'eq_bool comes back as an Err');
  assert.equal(lines[27], 'test::failed: flag: expected false, found true', 'and says which way round');
  assert.equal(lines[28], 'ok', 'decimals compare by value, so 0.10 equals 0.100');
  assert.equal(lines[29], 'ok');
  assert.equal(lines[30], 'ok', 'check passes');
  assert.equal(lines[31], 'test::failed: less: condition is false', 'and fails with its label');
  assert.equal(lines[32], 'test::failed: boom', 'fail carries the message it was given');
  assert.equal(lines[33], 'true false', 'passed reads a Result either way');
  assert.equal(lines[34], 'require passed', 'require returns quietly when the Result is Ok');
  assert.equal(lines[35], 'test::failed: bytes: expected 0x62, found 0x61');
  assert.equal(lines[36], 'ok', 'generic equality compares array contents');
  assert.equal(lines[37], 'true true', 'now_unix returns seconds, not milliseconds');
});

test('every time and testing native ran, so a missing one shows up as a short output', () => {
  const lines = runBoth(timeFixture, outDir('time3')).js.stdout.trim().split('\n');
  assert.equal(lines.length, 38);
});

test('testing::require traps at the call site, with the same message on both backends', () => {
  const { interp, js } = runBoth(trapFixture, outDir('trap'));
  assert.equal(interp.status, 1, 'a failed require is a failing program');
  assert.equal(js.status, 1);
  assert.equal(js.stdout, interp.stdout);
  assert.equal(js.stderr, interp.stderr);
  assert.match(js.stderr, /testing_require_trap\.ruu:5:3: runtime error \[test\] check one: test::failed: one: expected 2, found 1/);
});

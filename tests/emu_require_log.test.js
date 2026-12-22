// RUU_REQUIRE_LOG HAS NEVER BEEN SEEN TO FAIL, AND THAT IS THE WHOLE POINT OF THIS FILE.
//
// tools/emu.sh's app stage installs, launches, screenshots and requires a usable PNG, and until
// 3d0cdbf8 that was all it asserted: a console example was green with its output missing or wrong,
// because the green meant "it installed, it launched, it drew something". 3d0cdbf8 added
// require_log - the patterns the program's own output must match, read out of
// `adb logcat -d -s ruu:I` - and shipped it with no test.
//
// An assertion added to a stage that has never been seen to fail is the same class of thing as the
// green it replaces. So this file runs the SHIPPED function, extracted from tools/emu.sh at test
// time rather than copied, against a fake `adb` that prints canned logcat, and asserts both
// directions: a matching log passes, and each way of being wrong reds with a message that names it.
//
// No emulator is involved and none is needed: the function's whole input is what adb prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const emuSh = join(root, 'tools', 'emu.sh');
const workflow = join(root, '.github', 'workflows', 'android-emulator.yml');
const dir = mkdtempSync(join(tmpdir(), 'ruu-emu-require-log-'));

// THE FUNCTION AS SHIPPED, not a copy of it: a test that re-implements the check cannot notice the
// check being deleted or changed.
function extractRequireLog() {
  const src = readFileSync(emuSh, 'utf8');
  const m = /^require_log\(\) \{[\s\S]*?\n\}/m.exec(src);
  assert.ok(m, 'require_log() is not in tools/emu.sh: the app stage\'s log assertion has been removed or renamed, and this test cannot pass by finding nothing');
  return m[0];
}
const FUNC = join(dir, 'require_log.sh');
writeFileSync(FUNC, extractRequireLog() + '\n');

// A fake adb: `adb logcat -d -s ruu:I` prints whatever the case wants, and nothing else is used.
const fakeBin = join(dir, 'bin');
mkdirSync(fakeBin, { recursive: true });
function makeFakeAdb(logcat) {
  const logFile = join(dir, `logcat-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(logFile, logcat);
  const adb = join(dir, 'bin', 'adb');
  writeFileSync(adb, `#!/bin/sh\ncat ${JSON.stringify(logFile)}\n`);
  chmodSync(adb, 0o755);
  return adb;
}

// Run the shipped function with a given logcat and RUU_REQUIRE_LOG, and return what a dispatcher
// would see: the exit status and the combined output.
function runRequireLog({ logcat, requireLog, pkg = 'dev.ruu.demo' }) {
  makeFakeAdb(logcat);
  const shots = mkdtempSync(join(dir, 'shots-'));
  const script = join(dir, 'run.sh');
  writeFileSync(script, [
    'set -u',
    `SHOTS=${JSON.stringify(shots)}`,
    `source ${JSON.stringify(FUNC)}`,
    'require_log "$1"',
  ].join('\n') + '\n');
  const r = spawnSync('bash', [script, pkg], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH}`, RUU_REQUIRE_LOG: requireLog },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, taps: existsSync(join(shots, 'taps.txt')) ? readFileSync(join(shots, 'taps.txt'), 'utf8') : '' };
}

const CLEAN = [
  '12-22 10:00:00.000  1234  1240 I ruu     : words 18 distinct 12 capacity 16',
  '12-22 10:00:00.001  1234  1240 I ruu     : consistent true',
  '12-22 10:00:00.002  1234  1240 I ruu     : program stopped: code 0',
].join('\n') + '\n';

test('a program that printed its lines and stopped cleanly passes', () => {
  const r = runRequireLog({ logcat: CLEAN, requireLog: 'words 18 distinct 12 capacity 16' });
  assert.equal(r.status, 0, `expected a pass, got ${r.status}: ${r.out}`);
  assert.match(r.out, /required log: .*words 18 distinct 12 capacity 16/, 'the matched line has to be in the log the dispatcher reads');
  assert.match(r.out, /finished: program stopped: code 0/);
});

// THE ONE THE ROW ASKS FOR: a run against a line that is not printed.
test('a line that is not printed reds the stage and names the pattern', () => {
  const r = runRequireLog({ logcat: CLEAN, requireLog: 'words 99 distinct 99 capacity 99' });
  assert.notEqual(r.status, 0, `an absent required line passed: ${r.out}`);
  assert.match(r.out, /printed no line matching \/words 99 distinct 99 capacity 99\//, `the failure has to name the pattern it wanted: ${r.out}`);
  assert.match(r.out, /words 18 distinct 12 capacity 16/, 'the last lines of the log belong in the failure, so the reader sees what WAS printed');
});

test('several patterns are all required, and the failure names only the missing one', () => {
  const r = runRequireLog({ logcat: CLEAN, requireLog: 'words 18 distinct 12 capacity 16;;absent line here;;consistent true' });
  assert.notEqual(r.status, 0, `a missing pattern among present ones passed: ${r.out}`);
  assert.match(r.out, /printed no line matching \/absent line here\//, `the failure must name the missing pattern: ${r.out}`);
  assert.doesNotMatch(r.out, /printed no line matching .*words 18/, 'a pattern that DID match must not be named as missing');
});

test('the patterns are extended regular expressions, not fixed strings', () => {
  const r = runRequireLog({ logcat: CLEAN, requireLog: 'words [0-9]+ distinct [0-9]+ capacity [0-9]+' });
  assert.equal(r.status, 0, `an ERE that matches the printed line did not pass: ${r.out}`);
});

test('printing the right lines and then dying is not a pass', () => {
  const logcat = CLEAN.replace('program stopped: code 0', 'program stopped: code 3');
  const r = runRequireLog({ logcat, requireLog: 'words 18 distinct 12 capacity 16' });
  assert.notEqual(r.status, 0, `a program that exited 3 passed because its lines matched: ${r.out}`);
  assert.match(r.out, /did not finish cleanly \(program stopped: code 3\)/, `the failure has to carry the code: ${r.out}`);
});

test('no "program stopped" line at all is not a pass either', () => {
  const logcat = CLEAN.replace('12-22 10:00:00.002  1234  1240 I ruu     : program stopped: code 0\n', '');
  const r = runRequireLog({ logcat, requireLog: 'words 18 distinct 12 capacity 16' });
  assert.notEqual(r.status, 0, `a program that never reported finishing passed: ${r.out}`);
  assert.match(r.out, /no 'program stopped' line on the ruu tag at all/, `the failure must say the line was absent: ${r.out}`);
});

test('a requirement of only whitespace is a failure, not a vacuous pass', () => {
  const r = runRequireLog({ logcat: CLEAN, requireLog: '   ' });
  assert.notEqual(r.status, 0, `whitespace asserted nothing and passed: ${r.out}`);
  assert.match(r.out, /holds no pattern, so it asserts nothing/, `the failure must say the value asserted nothing: ${r.out}`);
});

// The input a dispatcher reads, so the description and the behaviour cannot drift apart silently.
test('the workflow input exists and says it greps logcat, takes a regex, and separates with ;;', () => {
  const yml = readFileSync(workflow, 'utf8');
  assert.match(yml, /^ {6}require_log:$/m, 'android-emulator.yml has no require_log input, so RUU_REQUIRE_LOG can never be set by a dispatch');
  const block = /^ {6}require_log:\n([\s\S]*?)\n {2}\S/m.exec(yml);
  assert.ok(block, 'the require_log input has no body');
  assert.match(block[1], /logcat -d -s ruu:I/, 'the description has to say which log is grepped');
  assert.match(block[1], /grep -E/, 'the description has to say the patterns are extended regular expressions');
  assert.match(block[1], /;;/, 'the description has to say how several patterns are separated');
  assert.match(block[1], /program stopped: code 0/, 'the description has to say it also asserts a clean stop');
  assert.match(yml, /RUU_REQUIRE_LOG: \$\{\{ inputs\.require_log \}\}/, 'the input is declared but never passed to the stage');
});

test('the stage calls require_log only after the screenshot, so the log it reads is the one the picture was taken against', () => {
  const src = readFileSync(emuSh, 'utf8');
  const shoot = src.indexOf('shoot "$pkg" app.png');
  const call = src.indexOf('require_log "$pkg"');
  assert.ok(shoot > 0 && call > 0, 'app_stage no longer screenshots or no longer calls require_log');
  assert.ok(call > shoot, 'require_log runs before the capture, so it can read a log the picture does not show');
});

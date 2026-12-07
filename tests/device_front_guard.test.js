// tools/device-tests-bridge.sh decides whether a red line is a product failure or a check that was
// measuring the wrong window. A run reported the app "did not start" for every check after the
// document picker had been opened: the app was alive, the picker was in front, and the script read
// that as a broken app. These tests take the script's own functions - not a copy of them - and drive
// them with the two dumpsys shapes Android actually prints, so the guard cannot rot silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-frontguard-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The function as the script defines it, so a change to the parsing is a change to this test.
function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/device-tests-bridge.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

const OURS = `ACTIVITY MANAGER ACTIVITIES (dumpsys activity activities)
  * Task{1234 #1 type=standard A=10123:dev.ruu.bridgedevice}
    mResumedActivity: ActivityRecord{abc123 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity t1}
`;
const PICKER = `  topResumedActivity=ActivityRecord{def456 u0 com.android.documentsui/.picker.PickActivity t2}
`;

function harness(dumpsys, body) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(out);
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash\ncase "$*" in *"dumpsys activity activities"*) cat ${JSON.stringify(join(d, 'ds.txt'))} ;; esac\nexit 0\n`);
  chmodSync(stub, 0o755);
  writeFileSync(join(d, 'ds.txt'), dumpsys);
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${stub}`,
    'PKG=dev.ruu.bridgedevice',
    `OUT=${out}`,
    'CHECKS=0; FAILS=0; SKIPS=0; UNPROVEN=0; VERDICTS=0; SECTION_VERDICTS=0',
    'say() { printf "%s\\n" "$*"; }',
    extract('top_activity'),
    extract('front_is_ours'),
    // fail_no_answer prints the channel files, so the harness needs the reader it uses. Empty here:
    // what is under test is which line a red becomes, not the file contents.
    'get() { cat "${1:-}" 2>/dev/null; }',
    extract('fail_no_answer'),
    extract('fail'),
    body,
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return { out: String(r.stdout) + String(r.stderr), status: r.status, dir: d };
}

test('top_activity reads both shapes Android prints, and front_is_ours answers for each', () => {
  const a = harness(OURS, 'top_activity; front_is_ours && echo OURS || echo NOT');
  assert.match(a.out, /dev\.ruu\.bridgedevice\/dev\.ruu\.app0\.MainActivity/);
  assert.match(a.out, /OURS/);
  const b = harness(PICKER, 'top_activity; front_is_ours && echo OURS || echo NOT');
  assert.match(b.out, /com\.android\.documentsui\/\.picker\.PickActivity/);
  assert.match(b.out, /NOT/);
});

test('a failure while our activity is in front is a FAIL and captures the activity stack', () => {
  const r = harness(OURS, 'fail "back: the count starts at 0 (wanted 0, got 1)"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^FAIL {2}back: the count starts at 0/m);
  assert.match(r.out, /FAILS=1 SKIPS=0/);
});

test('a failure that says the app never answered is a FAIL, whatever window is in front', () => {
  // The guard cannot explain a silent channel. Run 47635794368 had two sensor requests a program
  // inside the app took out from under the harness; both read as "not in front" and were skipped,
  // and the suite called itself green.
  const r = harness(PICKER, 'fail "camera: open (timeout)"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^FAIL {2}camera: open \(timeout\)/m);
  assert.match(r.out, /FAILS=1 SKIPS=0/);
  // The channel files go next to it, because that is where the answer would have been.
  assert.match(r.out, /chan_last: .*chan_req: .*chan_resp: /);
  assert.doesNotMatch(r.out, /^SKIP {2}/m);
});

test('a failure while a foreign window is in front is a FAIL that names it, never a SKIP', () => {
  // This used to be a SKIP ("a check that was measuring the wrong window"). Run 47769619170, main
  // 8af912c6: the ruu_side program stopped after step 14, the launcher came to the front, and eleven
  // assertions became SKIP while the job went GREEN. "I could not look" is not "fine".
  const r = harness(PICKER, 'fail "the SAF dialog carries no Save node"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^FAIL {2}the SAF dialog carries no Save node \[could not be evaluated, dev\.ruu\.bridgedevice was not in front: com\.android\.documentsui\/\.picker\.PickActivity\]/m);
  assert.match(r.out, /FAILS=1 SKIPS=0/);
  assert.doesNotMatch(r.out, /^SKIP {2}/m);
});

test('the run-47769619170 shape: launcher in front, eleven "no line at all" reds stay eleven FAILs and the job counts them', () => {
  const LAUNCHER = `  topResumedActivity=ActivityRecord{aa11 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity t3}
`;
  const names = ['sensor_watch', 'sensor_read', 'sensor_stop', 'screen_keep_on on', 'screen_keep_on off', 'notify', 'clipboard', 'vibrate', 'gps', 'record'];
  const body = [
    'fail "ruu_side: the program never reached its last line in 60s (logcat in x)"',
    ...names.map((n) => `fail "ruu_side: ${n} (no line at all; the file's lines for this name: none)"`),
    'echo "FAILS=$FAILS SKIPS=$SKIPS CHECKS=$CHECKS"',
  ].join('\n');
  const r = harness(LAUNCHER, body);
  assert.match(r.out, /FAILS=11 SKIPS=0 CHECKS=11/);
  assert.equal((r.out.match(/^FAIL {2}ruu_side: /gm) || []).length, 11);
  assert.doesNotMatch(r.out, /^SKIP {2}/m);
  assert.match(r.out, /nexuslauncher/);
});

test('the declared kinds are untouched: unproven() and skip() with a reason still count apart from FAIL', () => {
  const r = harness(OURS, [
    'unproven() { CHECKS=$((CHECKS+1)); UNPROVEN=$((UNPROVEN+1)); say "UNPROVEN  $*"; }',
    'skip() { CHECKS=$((CHECKS+1)); SKIPS=$((SKIPS+1)); say "SKIP  $*"; }',
    'unproven "camera: a test pattern"; skip "torch: no flash"; echo "FAILS=$FAILS SKIPS=$SKIPS UNPROVEN=$UNPROVEN"',
  ].join('\n'));
  assert.match(r.out, /FAILS=0 SKIPS=1 UNPROVEN=1/);
});

// A function that calls itself by its own name is the one bug the checks above cannot see: they
// extract a function and run it, so a header that recursed would only show up on a device, as a
// script that died before printing a single line. It did: section() was written as
// `section() { section "$*"; ... }`, which segfaults bash at the first header.
test('a launch that timed out is a FAIL, not a skip for the window in front', () => {
  // Run 47644312794: the app took longer than start_app's wait while the launcher's ANR window ate
  // the emulator, and `finish` and `location` were skipped as "the app did not start" - one line
  // before the same run showed the app in front. A timed-out launch is the app not answering.
  const r = harness(PICKER, 'fail "finish: the app did not start"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^FAIL {2}finish: the app did not start/m);
  assert.match(r.out, /FAILS=1 SKIPS=0/);
  assert.doesNotMatch(r.out, /^SKIP {2}/m);
});

test('no function in the device script calls itself', () => {
  const lines = script.split('\n');
  const bodies = new Map();
  let current = null;
  for (const line of lines) {
    const opens = line.match(/^([a-z_]+)\(\)\s*\{/);
    if (opens) { current = opens[1]; bodies.set(current, []); continue; }
    if (current === null) continue;
    if (line === '}') { current = null; continue; }
    bodies.get(current).push(line);
  }
  assert.ok(bodies.size > 5, `the script defines its helpers as functions (found ${bodies.size})`);
  // A comment is not a call: `# ... req runs inside $( ) ...` mentions the name without calling it,
  // and reading that as recursion failed this test for a year of runs nobody could see the reason for.
  const code = (line) => !/^\s*#/.test(line);
  // A name inside a message is not a call: shot() reports "shot $1: byte-identical to ..." and a
  // matcher that reads that quoted text as a call fails on a function that is correct. Strip the
  // quoted segments first, so what is left is the code and a name in a string is not a call.
  const unquoted = (line) => line.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
  const recursive = [...bodies].filter(([name, body]) =>
    body.some((line) => code(line) && new RegExp(`(^|[^\\w-])${name}(\\s|$)`).test(unquoted(line))));
  assert.deepEqual(recursive.map(([n]) => n), [], `these functions call themselves: ${recursive.map(([n]) => n).join(', ')}`);
});

test('section prints its header and the window in front, and reaches the line after it', () => {
  const body = [
    extract('top_activity'),
    extract('section'),
    'section "which wrapper is on the device"',
    'echo REACHED',
  ].join('\n');
  const r = harness(OURS, body);
  assert.match(r.out, /^-- which wrapper is on the device$/m);
  assert.match(r.out, /^ {3}in front: dev\.ruu\.bridgedevice\/dev\.ruu\.app0\.MainActivity$/m);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

// The program started, then the process went away: that is a crash and it is found at once, with
// the crash lines in the message, not after 60 s of waiting for a last line a dead process cannot
// print (run 47769619170: SIGSEGV on the ruu-cam thread in libjavacore.so right at camera_close).
function diedHarness({ pidAlive, logcatHasStep }) {
  const d = mkdtempSync(join(dir, 'pd-'));
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *pidof*) ${pidAlive ? 'echo 9450; exit 0' : 'exit 1'} ;;
  *"logcat -d"*) printf '%s\\n' '12-07 07:19:03.041  9450  9484 E libsigchain: reverting to SIG_DFL handler for signal 11, ucontext 0x72f845ecfac0' '12-07 07:19:03.059   519  2745 I ActivityManager: Process dev.ruu.bridgedevice (pid 9450) has died: fg  TOP ' ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const log = join(d, 'ruu-side-logcat.txt');
  writeFileSync(log, logcatHasStep ? '12-07 07:19:03.043  9450  9474 I ruu     : bridge-device: step 14 sensor_watch\n' : '12-07 07:19:00.000  9450  9474 I ruu     : something else\n');
  const file = join(d, 't.sh');
  writeFileSync(file, ['set -uo pipefail', `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', extract('app_running'), extract('program_died'),
    `out=$(program_died ${JSON.stringify(log)}); rc=$?; echo "rc=$rc out=$out"`].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return String(r.stdout) + String(r.stderr);
}
test('program_died: a dead process after the program printed a step is a crash, with its lines', () => {
  const out = diedHarness({ pidAlive: false, logcatHasStep: true });
  assert.match(out, /rc=0 /);
  assert.match(out, /signal 11/);
  assert.match(out, /has died/);
});
test('program_died: a live process, or a program that printed nothing yet, is not a crash', () => {
  assert.match(diedHarness({ pidAlive: true, logcatHasStep: true }), /rc=1 out=$/m);
  assert.match(diedHarness({ pidAlive: false, logcatHasStep: false }), /rc=1 out=$/m);
});

// The shot gate compares a picture with EVERY earlier one and the app's own after-launch frame, not
// only the one before it. Run 47769596135: 01-save-dialog, 03-files-settings and 06-back-counted
// were one black frame, equal to screenshots/after-launch.png, and each differed from the picture
// taken just before it, so the previous-file-only gate passed all three.
function shotHarness(frames) {
  const d = mkdtempSync(join(dir, 'sh-'));
  const out = join(d, 'out');
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  writeFileSync(join(out, 'screenshots', 'after-launch.png'), 'BASE');
  writeFileSync(join(d, 'frames.txt'), frames.join('\n') + '\n');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
if [ "$1" = exec-out ]; then
  n=$(cat ${JSON.stringify(join(d, 'n'))} 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${JSON.stringify(join(d, 'n'))}
  printf '%s' "$(sed -n "\${n}p" ${JSON.stringify(join(d, 'frames.txt'))})"
fi
exit 0
`);
  chmodSync(stub, 0o755);
  const file = join(d, 't.sh');
  writeFileSync(file, ['set -uo pipefail', `ADB=${stub}`, `OUT=${out}`, 'SHOTS=0',
    'PKG=dev.ruu.bridgedevice',
    'say() { printf "%s\\n" "$*"; }',
    // The picture now establishes focus first, so the harness supplies the window it reads: our own
    // activity holds it, which is the normal case these two tests are about.
    'focused_window() { printf "%s" "mCurrentFocus=Window{1 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity}"; }',
    'fail() { echo "FAIL  $*"; }',
    extract('seen_before'), extract('ensure_focus'), extract('shot'),
    'shot first; shot second; shot third; shot fourth'].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return String(r.stdout) + String(r.stderr);
}
test('shot: a picture equal to the after-launch frame, or to a non-adjacent earlier one, is a FAIL naming it', () => {
  const o = shotHarness(['BASE', 'B', 'C', 'B']);
  assert.match(o, /^FAIL {2}shot first: byte-identical to after-launch\.png/m);
  assert.doesNotMatch(o, /FAIL {2}shot second/);
  assert.doesNotMatch(o, /FAIL {2}shot third/);
  assert.match(o, /^FAIL {2}shot fourth: byte-identical to 02-second\.png/m);
});
test('shot: four distinct pictures raise nothing', () => {
  assert.doesNotMatch(shotHarness(['A1', 'B', 'C', 'D']), /FAIL/);
});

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
    'CHECKS=0; FAILS=0; SKIPS=0; UNPROVEN=0',
    // The functions under test read their dumpsys fields through the shared helper, exactly as the
    // real script does, so the harness loads the same file rather than a copy of its body.
    `. ${JSON.stringify(join(root, 'tools/device-dumpsys-field.sh'))}`,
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

test('a failure that measured the foreign window is still a SKIP that names it, not a product bug', () => {
  // What the guard is for: an assertion about the screen, taken while another app owned the screen.
  const r = harness(PICKER, 'fail "the SAF dialog carries no Save node"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^SKIP {2}the SAF dialog carries no Save node \(not dev\.ruu\.bridgedevice in front: com\.android\.documentsui\/\.picker\.PickActivity\)/m);
  assert.match(r.out, /FAILS=0 SKIPS=1/);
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

// A skip that names an obstruction has to prove it with the picture it cites. Run 48313808611 skipped
// save_document on "the SAF dialog is in front" while the frame from that moment was the near-blank
// screen the app shows before any content is drawn, and byte-identical to a frame three minutes later
// in another stage. The predicate below is what turns that into a red instead of a skip.
test('obstruction_shown: a picture identical to our own screen proves nothing, a different one does', () => {
  const d = mkdtempSync(join(dir, 'obs-'));
  const ref = join(d, 'ref-before.png');
  const same = join(d, 'same.png');
  const other = join(d, 'other.png');
  const missing = join(d, 'never-taken.png');
  writeFileSync(ref, 'the app screen before the request\n');
  writeFileSync(same, 'the app screen before the request\n');
  writeFileSync(other, 'a dialog over it, with pixels of its own\n');
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    extract('obstruction_shown'),
    `if obstruction_shown ${ref} ${same}; then echo same=shown; else echo same=not-shown; fi`,
    `if obstruction_shown ${ref} ${other}; then echo other=shown; else echo other=not-shown; fi`,
    `if obstruction_shown ${missing} ${other}; then echo noref=shown; else echo noref=not-shown; fi`,
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  const out = r.stdout || '';
  assert.equal(r.status, 0, r.stderr);
  // The frame that was the observed defect: unchanged screen, so the obstruction claim has no evidence.
  assert.match(out, /^same=not-shown$/m);
  assert.match(out, /^other=shown$/m);
  // No reference means the claim cannot be checked, and a claim that cannot be checked is not a skip.
  assert.match(out, /^noref=not-shown$/m);
});

// The stage itself, read out of the script: the reference is taken before the request, the skip is
// gated on the picture, and the red for an unsupported claim goes through fail_no_screen rather than
// fail - fail() would see a foreign window in front and turn the red straight back into a skip.
test('save_document cannot skip on a dialog it did not photograph', () => {
  assert.match(script, /save_ref=\$\(shot_ref save-dialog\)/, 'a reference of our own screen is taken before the request');
  assert.match(script, /if obstruction_shown "\$save_ref" "\$save_shot"; then\n\s+skip "save_document/,
    'the dialog skip is gated on the picture showing something new');
  assert.match(script, /fail_no_screen "save_document: the dump names documentsui, but \$save_shot is byte-identical/,
    'an obstruction the picture cannot show is a red, and not through the front guard');
  assert.doesNotMatch(script, /skip "save_document: the SAF dialog is in front but carries no node labelled Save/,
    'the ungated skip is gone');
});

// THE WAIT, AND WHY IT HAS TO BE ABLE TO GIVE UP.
//
// On run 48813310568 the dump named documentsui and the capture was the pre-content frame, byte
// identical to the reference taken before the request: the dialog was in front, the system drew it
// after the stage looked, and the single capture could not tell that from a dialog this stage cannot
// see. wait_for_obstruction polls until the frame differs, bounded. Both halves are tested here: it
// stops at the first poll that differs, and it reports the bound when none does - a wait that never
// gives up would hang the row, and a wait that gave up silently would be the skip this guard exists
// to prevent.
function pollHarness({ differAt, polls, seconds }) {
  const d = mkdtempSync(join(dir, 'p-'));
  const out = join(d, 'out');
  mkdirSync(join(out, 'ref'), { recursive: true });
  const counter = join(d, 'n');
  const stub = join(d, 'adb');
  writeFileSync(stub, [
    '#!/bin/bash',
    `case "$*" in *"screencap"*)`,
    `  n=$(cat ${JSON.stringify(counter)} 2>/dev/null || echo 0); n=$((n+1)); printf '%s' "$n" > ${JSON.stringify(counter)}`,
    `  if [ "$n" -ge ${differAt} ]; then printf 'dialog-%s' "$n"; else printf 'same-frame'; fi ;;`,
    'esac',
    'exit 0',
  ].join('\n'));
  chmodSync(stub, 0o755);
  const ref = join(out, 'ref', 'save-dialog-before.png');
  writeFileSync(ref, 'same-frame');
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${stub}`,
    `OUT=${out}`,
    `OBSTRUCTION_POLLS=${polls}`,
    `OBSTRUCTION_POLL_SECONDS=${seconds}`,
    extract('obstruction_shown'),
    extract('wait_for_obstruction'),
    `wait_for_obstruction ${JSON.stringify(ref)}; echo "RC=$? USED=$OBSTRUCTION_POLLS_USED"`,
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return String(r.stdout) + String(r.stderr);
}

test('the wait stops at the first poll whose frame differs, and says which poll that was', () => {
  const out = pollHarness({ differAt: 3, polls: 20, seconds: 0 });
  assert.match(out, /RC=0 USED=3/, out);
});

test('the wait gives up at the bound and reports the count instead of waiting forever', () => {
  const out = pollHarness({ differAt: 999, polls: 4, seconds: 0 });
  assert.match(out, /RC=1 USED=4/, out);
});

// Run 50465271009: the poll succeeded at poll 2 - the screen had changed - and the stage then took a
// fresh capture, compared THAT against the reference, found it identical and reported "nothing new
// was drawn". Both statements were true of different moments and the verdict named the wrong one.
// The frame the poll saw is now the frame the stage compares, so the evidence and the compared image
// are the same object.
test('the frame the poll saw is the frame it hands back, not a later capture', () => {
  const d = mkdtempSync(join(dir, 'p-'));
  const out = join(d, 'out');
  mkdirSync(join(out, 'ref'), { recursive: true });
  const counter = join(d, 'n');
  const stub = join(d, 'adb');
  writeFileSync(stub, [
    '#!/bin/bash',
    `case "$*" in *"screencap"*)`,
    `  n=$(cat ${JSON.stringify(counter)} 2>/dev/null || echo 0); n=$((n+1)); printf '%s' "$n" > ${JSON.stringify(counter)}`,
    `  if [ "$n" -ge 2 ]; then printf 'dialog-at-%s' "$n"; else printf 'same-frame'; fi ;;`,
    'esac',
    'exit 0',
  ].join('\n'));
  chmodSync(stub, 0o755);
  const ref = join(out, 'ref', 'save-dialog-before.png');
  writeFileSync(ref, 'same-frame');
  const kept = join(out, 'kept.png');
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${stub}`,
    `OUT=${out}`,
    'OBSTRUCTION_POLLS=20',
    'OBSTRUCTION_POLL_SECONDS=0',
    extract('obstruction_shown'),
    extract('wait_for_obstruction'),
    `wait_for_obstruction ${JSON.stringify(ref)} ${JSON.stringify(kept)}; echo "RC=$? USED=$OBSTRUCTION_POLLS_USED"`,
    `echo "KEPT=$(cat ${JSON.stringify(kept)} 2>/dev/null)"`,
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  const text = String(r.stdout) + String(r.stderr);
  assert.match(text, /RC=0 USED=2/, text);
  assert.match(text, /KEPT=dialog-at-2/, `the frame the poll saw was not the frame handed back: ${text}`);
});

test('the stage waits before it photographs the dialog, and the verdict carries the poll count', () => {
  // Read from the script rather than from a copy, so removing the wait or dropping the count from
  // the verdict is a change to this test.
  const stage = script.slice(script.indexOf('if want_check save_document; then'));
  const wait = stage.indexOf('wait_for_obstruction "$save_ref"');
  const shot = stage.indexOf('shot save-dialog');
  assert.ok(wait >= 0, 'the save_document stage must wait for the obstruction before photographing it');
  assert.ok(shot > wait, 'the wait must come before the capture it is waiting for');
  assert.match(stage, /after \$\{OBSTRUCTION_POLLS_USED\} polls over \$\(\(OBSTRUCTION_POLLS_USED \* OBSTRUCTION_POLL_SECONDS\)\) s/,
    'the byte-identical verdict must name the polls and the seconds it waited');
});

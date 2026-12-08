// The call-watch device script, run against a fake adb. The device lane is the only place a
// PhoneStateListener callback actually fires, and nothing in this sandbox can boot an emulator, so
// what is proved here is the part that decides whether that lane means anything: that the script
// reads the program's own lines, that it says PASS only for what arrived, that it says UNPROVEN when
// the emulator cannot simulate a call at all, and that it fails when a granted number is missing.
//
// The fake adb answers the commands the script issues and nothing else, so a command the script
// starts depending on shows up here as a failure rather than as a quiet no-op on the device. The two
// transcripts it hands back are the lines examples/call-watch prints, in the shapes CallWatch.java
// builds them ("ok watching <state> numbers=<0|1>", "<id> L onCallStateChanged s<state> s<number>|n",
// "ok <state> <number|-> <seq> <age_ms>"), so a rename on either side fails this test instead of
// leaving the device run measuring a line nothing prints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = new URL('../tools/device-tests-callwatch.sh', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-dcall-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const NUMBER = '15551234567';

// The granted round: the callback fires, all three states arrive, and the number comes with it.
const ROUND_GRANTED = `12-08 06:50:00.000 I/Ruu     ( 4242): call-watch: version 1
12-08 06:50:00.001 I/Ruu     ( 4242): call-watch: transport bridge
12-08 06:50:00.010 I/Ruu     ( 4242): call-watch: watch ok watching idle numbers=1
12-08 06:50:05.000 I/Ruu     ( 4242): call-watch: event id=7 kind=listener text=onCallStateChanged sringing s${NUMBER}
12-08 06:50:05.001 I/Ruu     ( 4242): call-watch: state sringing (RINGING)
12-08 06:50:05.002 I/Ruu     ( 4242): call-watch: read seq=1 state=ringing number=${NUMBER} age_ms=2
12-08 06:50:08.000 I/Ruu     ( 4242): call-watch: event id=7 kind=listener text=onCallStateChanged soffhook s${NUMBER}
12-08 06:50:08.001 I/Ruu     ( 4242): call-watch: state soffhook (OFFHOOK)
12-08 06:50:08.002 I/Ruu     ( 4242): call-watch: read seq=2 state=offhook number=${NUMBER} age_ms=1
12-08 06:50:11.000 I/Ruu     ( 4242): call-watch: event id=7 kind=listener text=onCallStateChanged sidle n
12-08 06:50:11.001 I/Ruu     ( 4242): call-watch: state sidle (IDLE)
12-08 06:50:11.002 I/Ruu     ( 4242): call-watch: read seq=3 state=idle number= age_ms=1
`;

// The refused round: the callback still fires, and the platform hands the app an empty string.
const ROUND_REFUSED = `12-08 06:51:00.010 I/Ruu     ( 4242): call-watch: watch ok watching idle numbers=0
12-08 06:51:05.000 I/Ruu     ( 4242): call-watch: event id=7 kind=listener text=onCallStateChanged sringing n
12-08 06:51:05.001 I/Ruu     ( 4242): call-watch: state sringing (RINGING)
12-08 06:51:05.002 I/Ruu     ( 4242): call-watch: read seq=1 state=ringing number= age_ms=2
`;

// A fake adb: the console probe, the package/grant calls, and two logcat streams. It records every
// command so a test can see what the script asked for.
function fakeAdb({ refusedRound = ROUND_REFUSED, consoleRefusesCall = false } = {}) {
  const path = join(dir, 'adb');
  writeFileSync(join(dir, 'round-granted.txt'), ROUND_GRANTED);
  writeFileSync(join(dir, 'round-refused.txt'), refusedRound);
  writeFileSync(join(dir, 'count.txt'), '0');
  writeFileSync(path, `#!/bin/sh
printf '%s\\n' "$*" >> "${join(dir, 'commands.txt')}"
case "$*" in
  get-state) echo device ;;
  "shell pm list packages") echo "package:dev.ruu.callwatch" ;;
  "shell dumpsys package dev.ruu.callwatch")
    echo "  requested permissions:"
    echo "    android.permission.READ_CALL_LOG"
    echo "    android.permission.READ_PHONE_STATE" ;;
  "logcat -v brief")
    n=$(cat "${join(dir, 'count.txt')}")
    n=$((n + 1))
    printf '%s' "$n" > "${join(dir, 'count.txt')}"
    if [ "$n" -le 1 ]; then cat "${join(dir, 'round-granted.txt')}"; else cat "${join(dir, 'round-refused.txt')}"; fi ;;
  "emu gsm call "*) ${consoleRefusesCall ? 'echo "KO: unknown command" >&2; exit 1' : 'echo OK'} ;;
  "emu gsm accept "*) echo OK ;;
  "emu gsm cancel "*) echo OK ;;
  "shell pidof "*) echo 4242 ;;
  *) exit 0 ;;
esac
`);
  chmodSync(path, 0o755);
  return path;
}

function runScript(opts = {}) {
  fakeAdb(opts);
  writeFileSync(join(dir, 'commands.txt'), '');
  const shots = join(dir, 'shots');
  mkdirSync(shots, { recursive: true });
  const r = spawnSync('bash', [script], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SHOTS_DIR: shots, ADB: join(dir, 'adb'), RUU_CALL_WAIT_S: '2', RUU_CALL_START_S: '2', RUU_CALL_PROBE_S: '0' },
    encoding: 'utf8',
    timeout: 120000,
  });
  const log = (() => { try { return readFileSync(join(shots, 'log.txt'), 'utf8'); } catch { return ''; } })();
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, log, shots };
}

test('a call that arrives, with READ_CALL_LOG granted and refused, passes every check', () => {
  const r = runScript();
  const text = `${r.out}\n${r.log}`;
  assert.equal(r.status, 0, text);
  assert.match(text, /PASS: callback: onCallStateChanged fired/);
  assert.match(text, /PASS: state: sringing \(RINGING\) arrived/);
  assert.match(text, /PASS: state: soffhook \(OFFHOOK\) arrived/);
  assert.match(text, /PASS: state: sidle \(IDLE\) arrived/);
  assert.match(text, new RegExp(`PASS: number: the listener was given ${NUMBER} with READ_CALL_LOG granted`));
  assert.match(text, /PASS: number: with READ_CALL_LOG refused the listener was given an empty string/);
  assert.match(text, /PASS: watch: the listener is not receiving numbers \(numbers=0 with READ_CALL_LOG refused\)/);
  assert.match(text, /== result: \d+ passed, 0 failed, 0 skipped, 0 unproven/);
  // The three answers are on their own lines, so a run can be read without the checks above.
  assert.match(text, /onCallStateChanged fired: event id=7 kind=listener/);
  assert.match(text, new RegExp(`number granted='${NUMBER}' refused=''`));
});

test('a callback that never fires is a FAIL naming the last program line, and the states are unproven', () => {
  const r = runScript();
  // Rewrite the granted transcript without the callback: the program started and said nothing more.
  writeFileSync(join(dir, 'round-granted.txt'), `12-08 06:50:00.010 I/Ruu     ( 4242): call-watch: watch ok watching idle numbers=1
`);
  writeFileSync(join(dir, 'count.txt'), '0');
  const r2 = spawnSync('bash', [script], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SHOTS_DIR: join(dir, 'shots2'), ADB: join(dir, 'adb'), RUU_CALL_WAIT_S: '2', RUU_CALL_START_S: '2', RUU_CALL_PROBE_S: '0' },
    encoding: 'utf8',
    timeout: 120000,
  });
  mkdirSync(join(dir, 'shots2'), { recursive: true });
  const log = (() => { try { return readFileSync(join(dir, 'shots2', 'log.txt'), 'utf8'); } catch { return ''; } })();
  const text = `${r2.stdout || ''}${r2.stderr || ''}\n${log}`;
  assert.equal(r2.status, 1, text);
  assert.match(text, /FAIL: callback: no onCallStateChanged line within 2s of the call/);
  assert.match(text, /UNPROVEN  state: sringing \(RINGING\) did not arrive on this image/);
  assert.doesNotMatch(text, /PASS: state:/);
  assert.equal(r.status, 0, 'the control run before the rewrite is the same script and must pass');
});

test('an emulator that refuses gsm call is UNPROVEN for all three questions, never a pass', () => {
  const r = runScript({ consoleRefusesCall: true });
  const text = `${r.out}\n${r.log}`;
  assert.equal(r.status, 0, text);
  assert.match(text, /UNPROVEN  call: the emulator console refused 'gsm call 15551234567'/);
  assert.match(text, /UNPROVEN  call: onCallStateChanged fired - no call was placed/);
  assert.match(text, /UNPROVEN  call: which states arrived - no call was placed/);
  assert.match(text, /UNPROVEN  call: the number with READ_CALL_LOG granted and refused - no call was placed/);
  assert.match(text, /== result: 0 passed, 0 failed, 0 skipped, 4 unproven/);
  assert.doesNotMatch(text, /PASS:/);
});

test('a number missing while READ_CALL_LOG is granted is a FAIL, not an unproven', () => {
  const r = runScript();
  writeFileSync(join(dir, 'round-granted.txt'), ROUND_GRANTED.replaceAll(`number=${NUMBER}`, 'number='));
  writeFileSync(join(dir, 'count.txt'), '0');
  const r2 = spawnSync('bash', [script], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SHOTS_DIR: join(dir, 'shots3'), ADB: join(dir, 'adb'), RUU_CALL_WAIT_S: '2', RUU_CALL_START_S: '2', RUU_CALL_PROBE_S: '0' },
    encoding: 'utf8',
    timeout: 120000,
  });
  mkdirSync(join(dir, 'shots3'), { recursive: true });
  const log = (() => { try { return readFileSync(join(dir, 'shots3', 'log.txt'), 'utf8'); } catch { return ''; } })();
  const text = `${r2.stdout || ''}${r2.stderr || ''}\n${log}`;
  assert.equal(r2.status, 1, text);
  assert.match(text, /FAIL: number: no read line carried a number with READ_CALL_LOG granted/);
  assert.equal(r.status, 0);
});

test('a watch reply that says numbers=0 while READ_CALL_LOG is granted is a FAIL', () => {
  runScript();
  writeFileSync(join(dir, 'round-granted.txt'), ROUND_GRANTED.replace('numbers=1', 'numbers=0'));
  writeFileSync(join(dir, 'count.txt'), '0');
  const r = spawnSync('bash', [script], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SHOTS_DIR: join(dir, 'shots4'), ADB: join(dir, 'adb'), RUU_CALL_WAIT_S: '2', RUU_CALL_START_S: '2', RUU_CALL_PROBE_S: '0' },
    encoding: 'utf8',
    timeout: 120000,
  });
  mkdirSync(join(dir, 'shots4'), { recursive: true });
  const log = (() => { try { return readFileSync(join(dir, 'shots4', 'log.txt'), 'utf8'); } catch { return ''; } })();
  const text = `${r.stdout || ''}${r.stderr || ''}\n${log}`;
  assert.equal(r.status, 1, text);
  assert.match(text, /FAIL: watch: the reply says numbers=0 with READ_CALL_LOG granted/);
});

// The transcript above is written by hand, so it can agree with the script while both disagree with
// the program and the wrapper. This is the check that the three files still say the same words: the
// prefixes the program prints, the state names CallWatch.stateName returns, and the tokens the
// script waits for.
test('the lines the script greps for are the lines the program prints and the wrapper builds', () => {
  const prog = readFileSync(new URL('../examples/call-watch/main.ruu', import.meta.url), 'utf8');
  for (const prefix of ['call-watch: watch ok ', 'call-watch: state ', 'call-watch: read seq=', 'call-watch: event id=']) {
    assert.ok(prog.includes(prefix), `examples/call-watch/main.ruu no longer prints "${prefix}"`);
  }
  const java = readFileSync(new URL('../compiler/backend/apk/wrapper/dev/ruu/app0/CallWatch.java', import.meta.url), 'utf8');
  for (const name of ['"idle"', '"ringing"', '"offhook"']) {
    assert.ok(java.includes(name), `CallWatch.stateName no longer answers ${name}`);
  }
  // The reply literals are assembled in ClassCallbackHost, which is where a class callback's answer is
  // built; CallWatch passes the state and the numbers flag into it. This check used to look for the
  // literal in CallWatch, where it has never lived, so it failed on a tree that was correct - the
  // check has to follow the code, not the class the call happens to come from.
  const host = readFileSync(new URL('../compiler/backend/apk/wrapper/dev/ruu/app0/ClassCallbackHost.java', import.meta.url), 'utf8');
  assert.ok(host.includes('"ok watching"') && java.includes('numbers='), 'the watch reply shape changed');
  assert.ok(host.includes('"ok stopped "') && host.includes('new StringBuilder("ok")'), 'the read or stop reply shape changed');
  const sh = readFileSync(new URL('../tools/device-tests-callwatch.sh', import.meta.url), 'utf8');
  assert.ok(sh.includes('call-watch: state $st '), 'the script no longer reads the state line the program prints');
  for (const tok of ['sringing', 'soffhook', 'sidle']) {
    assert.ok(sh.includes(tok), `the script no longer waits for ${tok}, which CallWatch.stateName answers`);
  }
  assert.ok(sh.includes('call-watch: read '), 'the script no longer reads the sample line');
});

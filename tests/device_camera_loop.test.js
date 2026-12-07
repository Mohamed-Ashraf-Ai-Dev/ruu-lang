// tools/device-tests-camera-loop.sh against a stand-in adb that plays back one round of the
// program's logcat. What is under test is the verdict: a clean loop passes, a process that dies at
// iteration 37 is a FAIL that names the iteration, the timing and the crash lines, a camera that
// never opens is a FAIL and not a skip, and the rate lines keep the timings apart.
// Run 47769619170 (main 8af912c6): SIGSEGV on the ruu-cam thread in libjavacore.so at camera_close.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'tools/device-tests-camera-loop.sh');
const dir = mkdtempSync(join(tmpdir(), 'ruu-camloop-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const TIMINGS = ['immediate', 'after-frame', 'delay30', 'delay400'];
const timing = (i) => TIMINGS[i % 4];

function lines({ upTo = 60, openFail = false, dieAt = null, closeFailAt = null, aliveAt = [], noVersion = false }) {
  const out = noVersion ? [] : ['12-07 07:19:00.000 I/ruu(9450): camera-loop: version 3 iters=60'];
  for (let i = 0; i < upTo; i++) {
    const t = timing(i);
    out.push(`12-07 07:19:00.000 I/ruu(9450): camera-loop: start iter=${i} timing=${t}`);
    if (openFail) { out.push(`12-07 07:19:00.100 I/ruu(9450): camera-loop: open iter=${i} timing=${t} FAIL no camera`); continue; }
    out.push(`12-07 07:19:00.100 I/ruu(9450): camera-loop: open iter=${i} timing=${t} ok 320 240 90`);
    if (dieAt === i) return out;
    if (closeFailAt === i) out.push(`12-07 07:19:00.200 I/ruu(9450): camera-loop: close iter=${i} timing=${t} FAIL busy`);
    else out.push(`12-07 07:19:00.200 I/ruu(9450): camera-loop: close iter=${i} timing=${t} ok ${aliveAt.includes(i) ? 'closed thread_alive' : 'closed'}`);
  }
  return out;
}

function run(scenario, extra = {}) {
  const d = mkdtempSync(join(dir, 's-'));
  const out = join(d, 'out');
  mkdirSync(out);
  const body = scenario.body;
  writeFileSync(join(d, 'logcat.txt'), body.join('\n') + '\n');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  "get-state") echo device ;;
  *"pm list packages"*) echo package:dev.ruu.cameraloop ;;
  *"logcat -d"*) printf '%s\\n' '12-07 07:19:03.041  9450  9484 E libsigchain: reverting to SIG_DFL handler for signal 11, ucontext 0x72f845ecfac0' '12-07 07:19:03.059   519  2745 I ActivityManager: Process dev.ruu.cameraloop (pid 9450) has died: fg  TOP ' ;;
  *"logcat -v time"*) cat ${JSON.stringify(join(d, 'logcat.txt'))} ;;
  *pidof*) ${scenario.alive ? 'echo 9450; exit 0' : 'exit 1'} ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const r = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, ADB: stub, RUU_DEVICE_PACKAGE: 'dev.ruu.cameraloop', SHOTS_DIR: out, RUU_CAMERA_ROUNDS: '2', RUU_CAMERA_ROUND_S: '6', ...extra },
  });
  return { out: String(r.stdout) + String(r.stderr), status: r.status };
}

test('a clean loop: every iteration has its own PASS line with the iteration and the timing, exit 0', () => {
  const body = [...lines({}), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=60'];
  const r = run({ body, alive: true });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^PASS: round 1 iter 0 timing=immediate: opened and closed/m);
  assert.match(r.out, /^PASS: round 1 iter 37 timing=after-frame: opened and closed/m);
  assert.match(r.out, /^PASS: round 2 iter 59 timing=delay400: opened and closed/m);
  assert.match(r.out, /== result: 122 passed, 0 failed, 0 skipped, 0 unproven/);
  assert.match(r.out, /timing=delay30 started=30 clean=30 process_died_in=0/);
});

test('the process dies at iteration 37: a FAIL naming the iteration, the timing and the crash lines', () => {
  const body = lines({ upTo: 38, dieAt: 37 });
  const r = run({ body, alive: false });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^FAIL: round 1 iter 37 timing=after-frame: the app process DIED \(crash: .*signal 11.*has died/m);
  assert.match(r.out, /process_deaths=2/);
  assert.match(r.out, /timing=after-frame started=\d+ clean=\d+ process_died_in=2/);
  assert.doesNotMatch(r.out, /^SKIP/m);
});

test('the camera never opens: a FAIL for every iteration, never a SKIP and never a pass', () => {
  const body = [...lines({ openFail: true }), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=0 closed=0'];
  const r = run({ body, alive: true });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^FAIL: round 1 iter 0 timing=immediate: the camera did not open \(no camera\)/m);
  assert.match(r.out, /opened=0 closed=0 of 60/);
  assert.doesNotMatch(r.out, /^PASS: round 1 iter/m);
  assert.doesNotMatch(r.out, /^SKIP/m);
});

test('a program that printed nothing at all is a FAIL, not a skip', () => {
  const r = run({ body: ['12-07 07:19:00.000 I/other: nothing'], alive: true });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^FAIL: round 1: the program never printed its first iteration marker/m);
});

test('a close that answers an error is a FAIL naming the iteration and timing', () => {
  const body = [...lines({ closeFailAt: 5 }), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=59'];
  const r = run({ body, alive: true });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^FAIL: round 1 iter 5 timing=after-frame: close answered an error \(busy\)/m);
});

test('program_died here is the same function as the bridge script\'s', () => {
  const body = (f) => {
    const s = readFileSync(join(root, f), 'utf8');
    const a = s.indexOf('\nprogram_died() {');
    return s.slice(a + 1, s.indexOf('\n}\n', a) + 3);
  };
  assert.equal(body('tools/device-tests-camera-loop.sh'), body('tools/device-tests-bridge.sh'));
});

test('close answering thread_alive is counted per timing and is not a failure', () => {
  const body = [...lines({ aliveAt: [2, 6, 7] }), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=60'];
  const r = run({ body, alive: true });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^PASS: round 1 iter 2 timing=delay30: opened and closed \(close answered thread_alive/m);
  assert.match(r.out, /^PASS: round 1 iter 3 timing=delay400: opened and closed$/m);
  assert.match(r.out, /process_deaths=0 close_thread_alive=6/);
  assert.match(r.out, /timing=delay30 started=30 clean=30 process_died_in=0 close_thread_alive=4/);
  assert.match(r.out, /== result: 122 passed, 0 failed, 0 skipped, 0 unproven/);
});

test('a clean loop reports close_thread_alive=0 as a counted zero', () => {
  const body = [...lines({}), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=60'];
  const r = run({ body, alive: true });
  assert.match(r.out, /process_deaths=0 close_thread_alive=0/);
});

test('a death at the close of iter 0 is booked to iter 0 immediate, not to the iteration whose start line printed after it', () => {
  // The shape of run 47779697399: close reply, the signal, then the next iteration's start line.
  const body = [
    '12-07 08:31:17.318 I/ruu     (9450): camera-loop: start iter=0 timing=immediate',
    '12-07 08:31:17.925 I/ruu     (9450): camera-loop: open iter=0 timing=immediate ok 320 240 90',
    '12-07 08:31:18.020 I/ruu     (9450): camera-loop: close iter=0 timing=immediate ok closed',
    '12-07 08:31:18.020 E/libsigchain(9450): reverting to SIG_DFL handler for signal 11, ucontext 0x7476e1c25ac0',
    '12-07 08:31:18.020 I/ruu     (9450): camera-loop: start iter=1 timing=after-frame',
  ];
  const r = run({ body, alive: false });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^FAIL: round 1 iter 0 timing=immediate: the app process DIED \(its last marker before the crash was the close line/m);
  assert.match(r.out, /timing=immediate started=2 clean=0 process_died_in=2/);
  assert.match(r.out, /timing=after-frame started=0 clean=0 process_died_in=0/);
  assert.doesNotMatch(r.out, /^PASS: round 1 iter 0/m);
});

test('a log with no loop version line is a FAIL, and a version line is echoed per round', () => {
  const ok = [...lines({}), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=60'];
  const r1 = run({ body: ok, alive: true });
  assert.match(r1.out, /round 1: loop version 3 iters=60/);
  const old = [...lines({ noVersion: true }), '12-07 07:19:30.000 I/ruu(9450): camera-loop: done iters=60 opened=60 closed=60'];
  const r2 = run({ body: old, alive: true });
  assert.equal(r2.status, 1, r2.out);
  assert.match(r2.out, /^FAIL: round 1: no 'camera-loop: version' line/m);
});

test('the runner gives the camera loop a longer limit than 600 s, so 20 rounds are not cut off', () => {
  const ci = readFileSync(join(root, 'tools/ci-device-run.sh'), 'utf8');
  assert.match(ci, /script_limit=600/);
  assert.match(ci, /\*device-tests-camera-loop\.sh\) script_limit=1500/);
  assert.match(ci, /timeout "\$script_limit" bash "\$s"/);
  const sh = readFileSync(SCRIPT, 'utf8');
  assert.match(sh, /RUU_CAMERA_ROUNDS:-20/);
  assert.match(sh, /RUU_CAMERA_BUDGET_S:-1000/);
});

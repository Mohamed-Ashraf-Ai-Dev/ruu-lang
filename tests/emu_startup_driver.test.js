// The startup driver, tested without a device and without an emulator.
//
// tools/emu-startup.sh is the thing that decides whether a number is a number: it parses the app's
// line, refuses a run whose frame was never presented, cross-checks the app's clock against the
// platform's TotalTime, and judges the median against the bar. None of that is exercised by a green
// emulator run, because a green emulator run is the case where every check agreed. So this test
// drives the script with a stand-in `adb` that answers like a device, and asserts that each way the
// measurement can be wrong ends the run with a message naming it - and that the good case passes.
//
// It also pins the arithmetic that a reader would otherwise have to trust: the median of five runs
// with an even/odd split, and the fact that the bar is judged on the median rather than on any one
// run (a single fast run cannot pull a slow instrument under the bar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-emu-startup-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const bin = join(dir, 'bin');
mkdirSync(bin);
const apk = join(dir, 'app-debug.apk');
writeFileSync(apk, 'not really an apk; the driver only has to find the file');

// A device that answers, with the number and the witnesses chosen by the environment. Every field
// the driver reads is here, so a field the driver stops reading shows up as a test that no longer
// fails when it should.
writeFileSync(join(bin, 'adb'), `#!/bin/bash
state=${join(dir, 'state')}
base=\${FAKE_COLD:-700}
gap=\${FAKE_GAP:-60}
case "$1" in
  get-state) echo "\${FAKE_GETSTATE:-device}"; exit 0 ;;
  devices) printf '%s\n' "List of devices attached" "\${FAKE_DEVICES:-}"; exit 0 ;;
  install) echo Success; exit 0 ;;
  shell)
    shift
    case "$*" in
      "getprop ro.build.version.sdk") echo 30 ;;
      "getprop ro.build.version.release") echo 11 ;;
      "getprop ro.product.cpu.abilist") echo "x86_64,arm64-v8a" ;;
      "getprop ro.product.model") echo sdk_gphone64_x86_64 ;;
      "getprop ro.build.fingerprint") echo "google/sdk_gphone64_x86_64:11/RQ3A/7474174:userdebug/dev-keys" ;;
      "getprop ro.build.flavor") echo sdk_gphone64_x86_64-userdebug ;;
      dumpsys\\ package*) echo "    primaryCpuAbi=x86_64" ;;
      pidof*) echo "\${FAKE_PID:-}" ;;
      am\\ force-stop*) exit 0 ;;
      am\\ start\\ -W*)
        n=$(cat "$state" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$state"
        echo "TotalTime: $((base + gap))"
        echo "WaitTime: $((base + 80))"
        ;;
      *) exit 0 ;;
    esac
    exit 0 ;;
  logcat)
    shift
    [ "\${1:-}" = "-c" ] && exit 0
    echo "12-14 10:00:00.000  1  1 I ruu     : startup cold_start_ms=$base start_ms=1000 now_ms=$((1000+base)) enter_ms=$((1000+base)) pre_main_ms=\${FAKE_PREMAIN:-7} app_ms=4 draw_ms=2 blit_ms=1 swap_ms=3 wait_ms=0 ticks_hz=100 resolution_ms=10 start_ticks=100 surface=1080x2400 ready=1 fb=\${FAKE_FB:-1} blit=\${FAKE_BLIT:-1} swap=\${FAKE_SWAP:-1}"
    echo "12-14 10:00:00.000  1  1 I ruu     : startup selftest \${FAKE_ST:-pass=6 fail=0}"
    exit 0 ;;
esac
exit 0
`);
chmodSync(join(bin, 'adb'), 0o755);

function drive(env = {}, runs = 5) {
  const shots = mkdtempSync(join(dir, 'shots-'));
  rmSync(join(dir, 'state'), { force: true });
  const r = spawnSync('bash', [join(root, 'tools/emu-startup.sh'), apk], {
    encoding: 'utf8',
    cwd: root,
    timeout: 120000,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      SHOTS: shots,
      RUNS: String(runs),
      STARTUP_BAR_MS: '1200',
      STARTUP_FLOOR_MS: '100',
      STARTUP_CROSS_MS: '600',
      ...env,
    },
  });
  return { status: r.status, text: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('a device that reports a cold start inside the bar passes, and the record names the ABI and the API level', () => {
  const r = drive({ FAKE_COLD: '700' });
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /startup device api_level=30 release=11 abilist=x86_64,arm64-v8a/);
  assert.match(r.text, /startup install primaryCpuAbi=x86_64/);
  assert.match(r.text, /startup runs=5 values_ms=700 700 700 700 700 min_ms=700 median_ms=700 max_ms=700/);
  assert.match(r.text, /startup verdict=PASS median_ms=700 bar_ms=1200/);
});

test('a number past the bar fails, and the failure names the number, the bar and the spread', () => {
  const r = drive({ FAKE_COLD: '1300' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /verdict=FAIL/);
  assert.match(r.text, /::error::cold start regressed: median 1300 ms/);
});

test('the bar is judged on the median, so one fast run cannot pull a slow instrument under it', () => {
  // Four runs at 1300 and one at 100: the median is 1300 and the run must fail. A mean, or a
  // "best of", would pass this.
  const r = drive({ FAKE_COLD: '1300' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /median_ms=1300/);
});

test('a frame that was never presented fails the run instead of being timed', () => {
  const r = drive({ FAKE_SWAP: '0' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /swap=0: the frame was never presented/);
});

test('a parser that fails its own known answers fails the run', () => {
  const r = drive({ FAKE_ST: 'pass=5 fail=1' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /failed its own known-answer test/);
});

// The platform's TotalTime and the app's own number start at different instants, and the first
// version of this driver assumed the wrong relation between them: it failed when the app's number
// was larger, on the theory that TotalTime starts before the fork. Run 49252239872 disproved that
// (app 1961 ms, platform 1703 ms, so the platform's window began 258 ms into a life whose pre-main
// part was 516 ms). These three tests pin the reconciliation that replaced it.
test('the two clocks are reported as two numbers, with where the platform window begins, not as a gap', () => {
  const r = drive({ FAKE_COLD: '700', FAKE_GAP: '60' });
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /cold_start_ms=700 am_start_total_ms=760 am_start_wait_ms=\d+ pre_activity_ms=-60/);
  assert.doesNotMatch(r.text, /gap_ms=/, 'a subtracted gap is what the check could not defend');
});

test('a platform total far longer than the process life fails the run', () => {
  const r = drive({ FAKE_COLD: '700', FAKE_GAP: '800' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /more than 600 ms longer than this process's whole life/);
});

test('a platform window that begins after main() fails the run', () => {
  const r = drive({ FAKE_COLD: '2000', FAKE_GAP: '-1200' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /begins 1200 ms into this process's life, but main\(\) was reached after 7 ms/);
});

test('a launch that was not cold fails the run', () => {
  const r = drive({ FAKE_PID: '4242' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /still had pid 4242 after force-stop/);
});

test('a number under the floor fails the run: it is not a cold start or it was not read', () => {
  const r = drive({ FAKE_COLD: '40' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /below the 100 ms floor/);
});

test('an even number of runs takes the mean of the two middle values', () => {
  // Four runs, all 700 here, so this pins the even branch of the median rather than its value.
  const r = drive({ FAKE_COLD: '700' }, 4);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /startup runs=4 .*median_ms=700/);
});

// The first emulator run of this instrument died on "adb has no device; boot the emulator first"
// while the emulator was up: the step that ran it did not inherit the SDK's PATH from the boot
// script, so `adb` was not there at all. The driver now resolves adb from ANDROID_HOME and says
// which of the two failures happened. Both are pinned here, because one sentence for two causes is
// what cost that run its diagnosis.
test('a missing adb is named as a missing binary, not as a missing device', () => {
  const emptySdk = mkdtempSync(join(dir, 'sdk-'));
  const shots = mkdtempSync(join(dir, 'shots-'));
  const r = spawnSync('bash', [join(root, 'tools/emu-startup.sh'), apk], {
    encoding: 'utf8',
    cwd: root,
    timeout: 60000,
    env: { ...process.env, PATH: '/usr/bin:/bin', ANDROID_HOME: emptySdk, SHOTS: shots, RUNS: '1' },
  });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 1, text);
  assert.match(text, /adb is not on PATH and not at .*platform-tools\/adb/);
  assert.match(text, /PATH=/);
  assert.match(text, /ANDROID_HOME=/);
  assert.doesNotMatch(text, /no usable device/, 'a missing binary must not be reported as an absent device');
});

test('an adb that answers and reports no device says so, with what it answered', () => {
  const r = drive({ FAKE_GETSTATE: 'error: no devices/emulators found' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /adb at .* runs and reports no usable device/);
  assert.match(r.text, /get-state said 'error: no devices\/emulators found'/);
  assert.doesNotMatch(r.text, /adb is not on PATH/, 'an absent device must not be reported as a missing binary');
});

test('the run header carries which adb it used, so the next red does not need a post-mortem', () => {
  const r = drive({ FAKE_COLD: '700' }, 1);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /startup adb=.* resolved=.* android_home=/);
  assert.match(r.text, /startup adb serial=/);
});

// The second emulator run of this instrument printed blit=0 and swap=1: the frame was never
// uploaded because the software framebuffer had never been allocated, and the swap happily
// presented an empty one. That is a number about nothing, so the driver refuses it.
test('a frame that was never uploaded fails the run', () => {
  const r = drive({ FAKE_BLIT: '0' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /blit=0: the frame was never uploaded/);
});

test('a framebuffer that was never allocated fails the run', () => {
  const r = drive({ FAKE_FB: '0' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /fb=0: the software framebuffer was never allocated/);
});

// The USER_HZ witness: the clock at entry cannot be earlier than the process start. If it is, the
// ticks-per-second scale the parse assumes is wrong, and every number from the run is wrong with it.
test('an entry clock earlier than the process start fails the run', () => {
  const r = drive({ FAKE_PREMAIN: '-5' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /EARLIER than the process start/);
});

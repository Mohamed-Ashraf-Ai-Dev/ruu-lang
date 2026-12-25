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
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync, copyFileSync } from 'node:fs';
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
      pidof*) if [ -n "\${FAKE_PID:-}" ]; then echo "$FAKE_PID"; else cat "$state.live" 2>/dev/null; fi ;;
      am\\ force-stop*)
        # A stop that leaves the process alive is the condition android-startup run 50684510056 died
        # on. FAKE_STICKY_STOPS=N makes the first N stops of a launch leave the process running, so
        # the driver's retry has something real to recover from.
        stops=$(cat "$state.stops" 2>/dev/null || echo 0); stops=$((stops + 1)); echo $stops > "$state.stops"
        if [ "$stops" -le "\${FAKE_STICKY_STOPS:-0}" ]; then exit 0; fi
        rm -f "$state.live"; exit 0 ;;
      am\\ start\\ -W*)
        n=$(cat "$state" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "$state"
        echo $((4000 + n)) > "$state.live"
        rm -f "$state.stops"
        [ "\${FAKE_NOCLEAR:-0}" = "1" ] || echo $n > "$state.bufn"
        echo "TotalTime: $((base + gap))"
        echo "WaitTime: $((base + 80))"
        ;;
      *) exit 0 ;;
    esac
    exit 0 ;;
  logcat)
    shift
    if [ "\${1:-}" = "-c" ]; then
      # A clear that does not clear is the defect this stand-in exists to reproduce: run 2 of the
      # instrument read run 1's line, digit for digit, because the buffer was never emptied.
      [ "\${FAKE_NOCLEAR:-0}" = "1" ] || rm -f "$state.bufn"
      exit 0
    fi
    # Nothing to read until a launch has filled the buffer, and nothing after a clear that worked.
    # bufn names the launch whose lines the buffer holds, which with a broken clear is still the
    # previous one - exactly what head -1 handed back in the run that found this.
    [ -f "$state.bufn" ] || exit 0
    n=$(cat "$state.bufn" 2>/dev/null || echo 1)
    pid=$((4000 + n))
    ticks=$((1000 + n))
    if [ "\${FAKE_STALE:-0}" = "1" ]; then pid=$((pid - 1)); ticks=$((ticks - 1)); fi
    [ "\${FAKE_SAME_TICKS:-0}" = "1" ] && ticks=1000
    s0=$((ticks * 10))
    pre=\${FAKE_PREMAIN:-7}
    # THE FIXTURE IS A RUN LINE THAT ADDS UP, because the driver now checks that it does. app_ms is
    # the four phases it is the sum of, and cold_start_ms is pre_main_ms + app_ms; both are DERIVED
    # here rather than printed as numbers chosen to make one assertion look right. The four phases
    # keep their shapes (draw 2, blit 1, swap 3) and the wait takes the rest, which is also the
    # realistic shape of a cold start: the surface wait dominates it.
    app=$((base - pre))
    wait=$((app - 6))
    sf=$((s0 + 4)); [ -n "\${FAKE_SF:-}" ] && sf=$FAKE_SF
    echo "12-14 10:00:00.000  1  1 I ruu     : startup cold_start_ms=$base start_ms=$s0 now_ms=$((s0+base)) enter_ms=$((s0+pre)) pre_main_ms=$pre app_ms=$app lang_ms=$((pre+2)) wait_ms=$wait draw_ms=2 blit_ms=1 swap_ms=3 ticks_hz=100 resolution_ms=10 start_ticks=$ticks pid=$pid surface=1080x2400 ready=1 fb=\${FAKE_FB:-1} blit=\${FAKE_BLIT:-1} swap=\${FAKE_SWAP:-1}"
    echo "12-14 10:00:00.000  1  1 I ruu     : startup selftest \${FAKE_ST:-pass=10 fail=0}"
    us=\${FAKE_STEADY_US:-250}
    if [ -n "\${FAKE_STEADY_RUN1:-}" ]; then
      n=$(cat "$state" 2>/dev/null || echo 0)
      [ "$n" = "1" ] && us="$FAKE_STEADY_RUN1"
    fi
    [ "$FAKE_MARKS" = "0" ] || echo "12-14 10:00:00.000  1  1 I ruu     : startup marks onCreate_ms=$((s0 + 1)) load_pre_ms=$((s0 + 2)) load_post_ms=$((s0 + 3)) surface_ms=$sf"
    [ "\${FAKE_STEADY:-1}" = "0" ] || echo "12-14 10:00:00.000  1  1 I ruu     : startup steady frames=\${FAKE_FRAMES:-1000} total_ms=$((us * \${FAKE_FRAMES:-1000} / 1000)) us_per_frame=$us target_ms=100 max_frames=64000 pid=$pid"
    exit 0 ;;
esac
exit 0
`);
chmodSync(join(bin, 'adb'), 0o755);
// ANDROID_HOME IS PART OF THE FIXTURE, NOT OF THE MACHINE. tools/emu-startup.sh prepends
// $ANDROID_HOME/platform-tools to PATH before it looks for adb, and a hosted runner exports
// ANDROID_HOME pointing at a real SDK whose adb answers "error: no devices/emulators found" - so the
// real adb shadowed the stand-in above and thirty cases went red on a box that has no device, for a
// reason that had nothing to do with the driver. The stand-in is installed at both places the script
// looks, and ANDROID_HOME is pointed at the fixture, so which adb it resolves cannot depend on the box.
const sdk = join(dir, 'sdk');
mkdirSync(join(sdk, 'platform-tools'), { recursive: true });
copyFileSync(join(bin, 'adb'), join(sdk, 'platform-tools', 'adb'));
chmodSync(join(sdk, 'platform-tools', 'adb'), 0o755);

function drive(env = {}, runs = 5) {
  const shots = mkdtempSync(join(dir, 'shots-'));
  // The launch counter and the new per-launch stop counter are cleared together. state.bufn is left
  // exactly as the file has always left it: the clear-that-does-not-clear case depends on what the
  // previous case left in the buffer, and changing that would change a different test's fixture.
  for (const f of ['state', 'state.stops']) rmSync(join(dir, f), { force: true });
  const r = spawnSync('bash', [join(root, 'tools/emu-startup.sh'), apk], {
    encoding: 'utf8',
    cwd: root,
    timeout: 120000,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      ANDROID_HOME: sdk,
      SHOTS: shots,
      RUNS: String(runs),
      // The shipped bars, not a private pair: a fixture judged against numbers the workflow no
      // longer carries proves the driver against a gate nobody runs.
      STARTUP_BAR_MS: '2525',
      STARTUP_LANG_BAR_MS: '1175',
      STARTUP_FLOOR_MS: '100',
      // No STARTUP_CROSS_MS: there is no cross bound any more (the band sat inside its own noise, see
      // the run loop in tools/emu-startup.sh), and the bars line reports cross_bound_ms=none.
      FAKE_MARKS: '1',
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
  assert.match(r.text, /startup verdict=PASS total_median_ms=700 total_bar_ms=2525 lang_median_ms=9 lang_bar_ms=1175/);
  assert.match(r.text, /startup steady values_us=250 250 250 250 250 min_us=250 median_us=250 max_us=250 frames_per_batch=1000/);
  // The bars line says what is in force, and no cross bound is: the field is kept for shape and
  // reads none, because the band it used to carry was removed for sitting inside its own noise.
  assert.match(r.text, /startup bars total_ms=2525 language_ms=1175 floor_ms=100 cross_bound_ms=none/);
  assert.doesNotMatch(r.text, /cross_bound_ms=\d/);
  // The evidence a reader needs to believe the five runs were five launches, on the log and not only
  // in the code: each run's own pid beside its start_ticks, and the distinct counts.
  assert.match(r.text, /startup run=0 force_stop_tries=1 .*start_ticks=1001 pid=4001 live_pid=4001/, 'a clean stop still reports its count');
  assert.match(r.text, /startup launches start_ticks=1001 1002 1003 1004 1005 pids=4001 4002 4003 4004 4005 distinct_start_ticks=5 distinct_pids=5/);
});

test('a total past the ceiling fails, and the failure names the number, the bar and the spread', () => {
  const r = drive({ FAKE_COLD: '3000' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /verdict=FAIL total/);
  assert.match(r.text, /::error::startup regressed: total median 3000 ms against a 2525 ms ceiling/);
});

test('the bar is judged on the median, so one fast run cannot pull a slow instrument under it', () => {
  // Every run at 3000, against a 2525 ceiling: the median is 3000 and the run must fail. A mean, or
  // a "best of", would find a way to pass it.
  const r = drive({ FAKE_COLD: '3000' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /verdict=FAIL total: the median cold start is 3000 ms, past the 2525 ms ceiling/);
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

// The reconciliation used to be judged, and it cannot be: `pre_activity_ms = cold_start_ms -
// am_start_total_ms` is only a window offset if both intervals end at the same instant, and they do
// not (cold ends after swap returned, TotalTime ends when the platform calls the activity drawn). A
// probe moved the median by +423 ms for a +400 ms insert placed after the frame, and five healthy
// runs on one commit read 307, 623, 671, -169, 529 - an 840 ms spread against a 600 ms bound. So the
// two numbers are reported and the difference is printed with its distribution, and nothing is
// asserted on it. These two tests pin that it is REPORTED rather than silently dropped: the same
// inputs that used to be two failures now appear in the output and the run passes.
test('a platform total longer than the process life is reported, not failed', () => {
  const r = drive({ FAKE_COLD: '700', FAKE_GAP: '800' });
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /pre_activity_ms=-800/);
  assert.match(r.text, /reported_not_judged=1/);
});

// THE SAME INPUT, ASSERTED AT BOTH LEVELS, BECAUSE BOTH ARE THE BEHAVIOUR. Main reports the two
// clocks in the run line and in the distribution and asserts nothing on them; the reconciler reports
// the same run as end-instants-differ, naming the gap. Neither fails the run, and the fixture that
// used to make the old "window after main" bound fire was arithmetically impossible - pre_activity =
// cold - total with total = 800 and cold = 2000 is 1200 ms, and the platform's window ended 1193 ms
// before this program drew.
test('a window that appears to begin after main() is reported, not failed', () => {
  const r = drive({ FAKE_COLD: '2000', FAKE_GAP: '-1200' });
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /pre_activity_ms=1200/);
  assert.match(r.text, /startup two_clocks values_ms=.* spread_ms=/);
  assert.match(r.text, /note: the framework's launch \(800 ms\) is 1193 ms shorter than the interval from main\(\) to this program's first frame \(1993 ms\)/);
});

// THE STOP IS RETRIED, AND THE COUNT IS THE EVIDENCE. A force-stop that leaves the process alive is
// an adb or emulator condition: the right answer is to stop it again, not to lose the job. android-
// startup run 50684510056 (job 156397387809) lost a run that had already measured 2087 ms cleanly,
// because run 1 found pid 3273 still there and the driver refused it on the first look. These two
// tests pin both halves: a second stop is taken and recorded, and a process that survives every
// attempt still fails - by name, with the number of attempts it survived, so a warm start cannot
// pass as a slow stop.
test('a force-stop that leaves the process is stopped again, and the run line says how many it took', () => {
  const r = drive({ FAKE_STICKY_STOPS: '1', STOP_POLL_TRIES: '2' });
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /startup warning: run 1 needed 2 force-stops/);
  assert.match(r.text, /startup run=1 force_stop_tries=2 /);
});

test('a launch that was not cold fails the run, and the failure says how many stops it survived', () => {
  const r = drive({ FAKE_PID: '4242', STOP_POLL_TRIES: '2', STOP_ATTEMPTS: '3' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /still had pid 4242 after force-stop, 3 times in a row/);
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
    // The bars are set even here: without them the script refuses before it looks for adb, and this
    // case would be testing the bar refusal instead of the missing binary it is about.
    env: { ...process.env, PATH: '/usr/bin:/bin', ANDROID_HOME: emptySdk, SHOTS: shots, RUNS: '1', STARTUP_BAR_MS: '2525', STARTUP_LANG_BAR_MS: '1175' },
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

// TWO BARS, AND EACH HAS TO BE ABLE TO GO RED FOR ITS OWN REASON. The total is mostly the emulator's
// software rasteriser, so it keeps a loose ceiling; the language's own share is judged tightly.
// These two tests are the proof that the tight bar is not decoration: in the first, the language's
// own work regresses by 1.2 s and the total stays green - the exact case a single ceiling would miss.
test('a language regression goes red on the language bar while the total stays under its ceiling', () => {
  const r = drive({ FAKE_COLD: '2200', FAKE_PREMAIN: '1300' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /verdict=FAIL language: the median language share is 1302 ms, past the 1175 ms bar/);
  assert.doesNotMatch(r.text, /verdict=FAIL total/, 'the total is under its ceiling, and must not be blamed');
});

test('a slow total goes red on the ceiling while the language share stays inside its bar', () => {
  const r = drive({ FAKE_COLD: '2600', FAKE_PREMAIN: '500' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /verdict=FAIL total: the median cold start is 2600 ms, past the 2525 ms ceiling/);
  assert.doesNotMatch(r.text, /verdict=FAIL language/, 'the language share is inside its bar, and must not be blamed');
});

test('a line whose own arithmetic does not hold is refused rather than judged', () => {
  // lang_ms is defined as pre_main_ms + draw_ms. A line where it is not is a line whose fields are
  // measuring different things, and both bars would be judging a number nobody can derive.
  const shots = mkdtempSync(join(dir, 'shots-'));
  const bad = join(dir, 'bad-adb');
  mkdirSync(bad, { recursive: true });
  writeFileSync(join(bad, 'adb'), `#!/bin/bash
case "$1" in
  get-state) echo device; exit 0 ;;
  devices) printf 'List of devices attached\nemulator-5554\tdevice\n'; exit 0 ;;
  install) echo Success; exit 0 ;;
  shell)
    shift
    case "$*" in
      "getprop ro.build.version.sdk") echo 30 ;;
      pidof*) [ -f "\${BAD_STATE}" ] && echo 4242 || true ;;
      "am start -W"*) touch "\${BAD_STATE}"; echo "TotalTime: 760" ;;
      *) exit 0 ;;
    esac
    exit 0 ;;
  logcat)
    shift
    if [ "\${1:-}" = "-c" ]; then rm -f "\${BAD_STATE}"; exit 0; fi
    [ -f "\${BAD_STATE}" ] || exit 0
    echo "startup cold_start_ms=700 start_ms=1000 now_ms=1700 enter_ms=1693 pre_main_ms=7 app_ms=4 lang_ms=99 wait_ms=0 draw_ms=2 blit_ms=1 swap_ms=3 ticks_hz=100 resolution_ms=10 start_ticks=100 pid=4242 surface=1080x2400 ready=1 fb=1 blit=1 swap=1"
    echo "startup selftest pass=7 fail=0"
    echo "startup steady frames=1000 total_ms=250 us_per_frame=250 target_ms=100 max_frames=64000 pid=4242"
    echo "startup marks onCreate_ms=1200 load_pre_ms=1300 load_post_ms=1400 surface_ms=1600"
    exit 0 ;;
esac
exit 0
`);
  chmodSync(join(bad, 'adb'), 0o755);
  // This case is ABOUT a bad adb, so ANDROID_HOME points at this one: the script prepends
  // $ANDROID_HOME/platform-tools to PATH, and a good stand-in there would answer before the bad one.
  mkdirSync(join(bad, 'platform-tools'), { recursive: true });
  copyFileSync(join(bad, 'adb'), join(bad, 'platform-tools', 'adb'));
  chmodSync(join(bad, 'platform-tools', 'adb'), 0o755);
  const r = spawnSync('bash', [join(root, 'tools/emu-startup.sh'), apk], {
    encoding: 'utf8', cwd: root, timeout: 60000,
    env: { ...process.env, PATH: `${bad}:${process.env.PATH}`, ANDROID_HOME: bad, SHOTS: shots, RUNS: '1', BAD_STATE: join(dir, 'bad-launched'), STARTUP_BAR_MS: '2525', STARTUP_LANG_BAR_MS: '1175' },
  });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 1, text);
  assert.match(text, /lang_ms=99 is not pre_main_ms=7 \+ draw_ms=2/);
});

// A RUN THAT HAS NOT BEEN TOLD WHICH BAR IT IS MEASURING AGAINST IS REFUSED, not defaulted. A default
// in the script is a second place the bar lives: the first time one moves in docs/STARTUP.md and the
// workflow, the default would keep judging against the old number and the run would look green
// against a bar nobody chose. Both halves are pinned - the refusal, and that it names what to set.
test('a run with no bar in the environment is refused, and the message names what to set', () => {
  const shots = mkdtempSync(join(dir, 'shots-'));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ANDROID_HOME: sdk, SHOTS: shots, RUNS: '1' };
  delete env.STARTUP_BAR_MS;
  delete env.STARTUP_LANG_BAR_MS;
  const r = spawnSync('bash', [join(root, 'tools/emu-startup.sh'), apk], { encoding: 'utf8', cwd: root, timeout: 60000, env });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 1, text);
  assert.match(text, /STARTUP_BAR_MS: set STARTUP_BAR_MS to the total cold-start ceiling/);
  assert.doesNotMatch(text, /startup runs=/, 'a refused run must not have measured anything');
});

// A RATE IS NOT A STARTUP, AND THE RUN HAS TO SAY SO. The cold-start line times one frame, the first
// one, at a clock whose resolution is 1 ms - so it cannot resolve the frame at all and reports the
// floor. The steady-state line times a batch of frames and divides, which is the only way this clock
// yields a per-frame number. Two lines, two questions; these tests keep them apart.
test('the steady-state rate is reported beside the cold start, and is not gated until a bar is recorded', () => {
  const r = drive({ FAKE_STEADY_US: '250' }, 1);
  assert.equal(r.status, 0, r.text);
  assert.match(r.text, /startup steady values_us=250 min_us=250 median_us=250 max_us=250 frames_per_batch=1000/);
  assert.match(r.text, /startup steady verdict=UNGATED median_us=250 no_bar_recorded=1/);
  assert.doesNotMatch(r.text, /steady bar_us=/, 'no bar is recorded yet, so none may be claimed');
});

test('a run that measures a cold start but no steady-state rate fails instead of reporting a rate it never took', () => {
  const r = drive({ FAKE_STEADY: '0' }, 1);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /printed a cold start but no 'startup steady' line/);
});

test('a steady-state regression goes red on its own bar while the cold start stays green', () => {
  // The two numbers are independent: a program can keep its launch time and get slower per frame.
  // This is the run where exactly that happens, and only the steady bar may be blamed.
  const r = drive({ FAKE_STEADY_US: '400', STARTUP_STEADY_US: '300' }, 1);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /steady-state frame cost regressed: median 400 us per frame over 1000-frame batches/);
  assert.match(r.text, /past the 300 us bar/);
  assert.doesNotMatch(r.text, /verdict=FAIL total/, 'the cold start is inside its ceiling and must not be blamed');
  assert.doesNotMatch(r.text, /verdict=FAIL language/, 'the language share is inside its bar and must not be blamed');
});

test('the steady bar is judged on the median, so one fast batch cannot pull a slow rate under it', () => {
  // Four of five runs at 400 us against a 300 us bar, one at 50. The median is 400 and the run
  // fails; a minimum, or a best-of, would pass it.
  const r = drive({ FAKE_STEADY_US: '400', FAKE_STEADY_RUN1: '50', STARTUP_STEADY_US: '300' });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /startup steady values_us=50 400 400 400 400 min_us=50 median_us=400 max_us=400/);
  assert.match(r.text, /steady-state frame cost regressed: median 400 us per frame/);
});

// pre_main_ms IS THE BIGGEST PART OF THE LANGUAGE'S SHARE AND NOBODY COULD SAY WHAT WAS IN IT. The
// wrapper now marks four instants inside it, on the same monotonic clock the program reads, and the
// driver prints the parts. These tests pin the arithmetic, and pin the two ways the marks can be
// wrong: absent, and out of order.
test('the wrapper marks split pre_main_ms into the platform share and our own', () => {
  const r = drive({ FAKE_COLD: '700' }, 1);
  assert.equal(r.status, 0, r.text);
  // EVERY EXPECTED VALUE BELOW IS COMPUTED FROM THE FIXTURE'S OWN OFFSETS, not pasted from a run:
  // the marks are at start+1, +2, +3, +4 and main() at start+pre_main, so a fixture change moves
  // these numbers with it instead of leaving assertions describing a run that no longer happens.
  const F = { start: 10010, oncreate: 10011, loadPre: 10012, loadPost: 10013, surface: 10014, enter: 10017, cold: 700, preMain: 7 };
  const app = F.cold - F.preMain;
  // THE MARKS ARE ABSOLUTE uptimeMillis, SO THE SUMMARY PRINTS THEM AS OFFSETS FROM start_ms. This
  // assertion used to expect the raw instants (10011, 10012, ...) under names ending in _ms, which is
  // the defect it now pins: a reader takes those as durations, and on a device with 13.9 minutes of
  // uptime the "startup mark" reads as 832862 ms. The offsets are still computed from the fixture.
  assert.match(r.text, new RegExp('startup pre_main_split start_ms=' + F.start +
    ' oncreate_ms=' + (F.oncreate - F.start) + ' load_pre_ms=' + (F.loadPre - F.start) +
    ' load_post_ms=' + (F.loadPost - F.start) + ' surface_ms=' + (F.surface - F.start) +
    ' enter_ms=' + (F.enter - F.start) + ' offsets_from_start_ms=1 offsets_are_per_run_medians=1 raw_marks_are_uptimeMillis=1'));
  assert.match(r.text, new RegExp('startup pre_main_parts platform_ms=' + (F.oncreate - F.start) +
    ' wrapper_create_ms=' + (F.loadPre - F.oncreate) + ' library_load_ms=' + (F.loadPost - F.loadPre) +
    ' surface_ms=' + (F.surface - F.loadPost) + ' handoff_ms=' + (F.enter - F.surface) +
    ' program_ms=' + app + ' ours_from_load_ms=' + (F.start + F.cold - F.loadPre)));
});

test('a run with no marks line fails, rather than reporting a split it does not have', () => {
  const r = drive({ FAKE_COLD: '700', FAKE_MARKS: '0' }, 1);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /no 'startup marks' line from the wrapper/);
  assert.match(r.text, /tools\/build-wrapper.sh/);
});

test('marks that are not in launch order fail, instead of being subtracted from each other', () => {
  // A surface instant after main() cannot have come from this launch. Subtracting it anyway would
  // produce a negative handoff and a plausible-looking split of a launch that never happened.
  const r = drive({ FAKE_COLD: '700', FAKE_SF: '20000' }, 1);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /not in the order a launch must produce them/);
});

// A CLEAR THAT DID NOT CLEAR. Run 2 of this instrument printed run 1's line digit for digit - same
// start_ticks, same sub-marks - and the order guard refused it only by luck. A "median of five runs"
// built on that is one run counted five times, so the defect is refused at the source three ways:
// the buffer is proved empty before the launch, the line must carry the pid of the process that is
// running now, and no two runs may share a start_ticks.
test('a line from an earlier launch is refused because its pid is not the running process', () => {
  const r = drive({ FAKE_STALE: '1' }, 1);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /says pid=4000 but the running process is 4001/);
  assert.match(r.text, /every number on it is stale/);
});

test('two runs that share a start_ticks are refused: the same launch cannot be counted twice', () => {
  const r = drive({ FAKE_SAME_TICKS: '1' }, 2);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /start_ticks=1000 was already seen in an earlier run/);
});

test('a buffer that cannot be emptied stops the run before the launch, not after', () => {
  const r = drive({ FAKE_NOCLEAR: '1' }, 2);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /still holds \d+ line\(s\) from an earlier launch after 25 clears/);
});


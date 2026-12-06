// tools/ci-device-run.sh decides whether a device run can produce evidence at all. Run 47598421268
// reported twenty product failures against a frozen emulator: EGL frame times of 59980 ms, a Pixel
// Launcher ANR dialog holding the focus, and every assertion after the first read against that
// dialog. A run like that has to say so, and it has to say so without losing the run.
//
// Run 47602158994 is the other half of the contract. The gate there read "frame time: 4950 ms" from a
// percentile over a handful of frames and exited 3 before the first device script, so four dispatches
// produced no device verdict at all - while the app's own logcat showed it had entered main() and its
// worst frame was 1028 ms. These tests take the script's own functions - not a copy - and drive them
// with the dumpsys output a healthy and a wedged emulator actually print.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/ci-device-run.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-invalidrun-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist in tools/ci-device-run.sh`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

const HEALTHY = `** Graphics info for pid 1234 [dev.ruu.bridgedevice] **
Total frames rendered: 42
Janky frames: 3 (7.14%)
50th percentile: 4ms
90th percentile: 9ms
95th percentile: 12ms
99th percentile: 20ms
`;
const WEDGED = `** Graphics info for pid 1234 [dev.ruu.bridgedevice] **
Total frames rendered: 40
50th percentile: 6778ms
90th percentile: 23221ms
95th percentile: 36778ms
99th percentile: 59980ms
`;
// What run 47602158994 actually printed: one frame, and a 99th percentile of 4950 ms.
const ONE_FRAME_4950 = `** Graphics info for pid 3760 [dev.ruu.bridgedevice] **
Total frames rendered: 1
50th percentile: 4950ms
90th percentile: 4950ms
95th percentile: 4950ms
99th percentile: 4950ms
`;
const NO_FRAMES = `** Graphics info for pid 1234 [dev.ruu.bridgedevice] **
Total frames rendered: 0
`;

const FOCUS_OURS = '  mCurrentFocus=Window{abc123 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity}\n';
const FOCUS_ANR = '  mCurrentFocus=Window{dff4ee0 u0 Application Not Responding: com.google.android.apps.nexuslauncher}\n';
// Run 47602158994: the dialog was on screen and mCurrentFocus still named the launcher's activity,
// so a gate that reads only mCurrentFocus cannot see it. This is the window list from that run.
const FOCUS_LAUNCHER_WITH_ANR_ON_TOP =
  '  mCurrentFocus=Window{8584d1e u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}\n' +
  '  Window #7 Window{2f1c8a1 u0 Application Not Responding: com.google.android.apps.nexuslauncher}:\n';
const WINDOWS_OURS_ONLY =
  '  mCurrentFocus=Window{abc123 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity}\n' +
  '  Window #3 Window{abc123 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity}:\n';

function run(gfxinfo, windows, body) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  writeFileSync(join(d, 'gfx.txt'), gfxinfo);
  writeFileSync(join(d, 'win.txt'), windows);
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"dumpsys gfxinfo"*) cat ${JSON.stringify(join(d, 'gfx.txt'))} ;;
  *"dumpsys window windows"*) cat ${JSON.stringify(join(d, 'win.txt'))} ;;
  *"dumpsys window"*) cat ${JSON.stringify(join(d, 'win.txt'))} ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `adb=${stub}`,
    'pkg=dev.ruu.bridgedevice',
    `out=${out}`,
    'max_frame_ms=1000',
    'min_frames=20',
    'invalid=""',
    extract('gfxinfo_dump'),
    extract('frame_time_ms'),
    extract('frames_rendered'),
    extract('front_window'),
    extract('anr_dialog'),
    extract('invalid_run'),
    extract('front_gate'),
    extract('frame_gate'),
    body,
    // The script's own last lines: an invalid run still ends as invalid, after the work.
    'if [ -n "$invalid" ]; then echo "RESULT: INVALID RUN ($invalid)"; exit 3; fi',
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return { out: String(r.stdout) + String(r.stderr), status: r.status, dir: d, outdir: out };
}

test('a wedged emulator marks the run INVALID and the device scripts still run', () => {
  const r = run(WEDGED, WINDOWS_OURS_ONLY, 'frame_gate; echo REACHED');
  assert.match(r.out, /^INVALID RUN: emulator frame time 59980 ms over 40 frames \(threshold 1000 ms\)$/m);
  assert.equal(r.status, 3, r.out);
  // The old gate exited here, which is how four dispatches produced no device verdict at all.
  assert.match(r.out, /REACHED/, 'the run must continue past the gate so the scripts can produce a verdict');
  assert.match(r.out, /^RESULT: INVALID RUN \(emulator frame time 59980 ms/m);
  assert.match(readFileSync(join(r.outdir, 'invalid-run.txt'), 'utf8'), /frame time: 59980 ms from 40 frames/);
});

test('a healthy emulator passes the frame gate and the run continues', () => {
  const r = run(HEALTHY, WINDOWS_OURS_ONLY, 'frame_gate; echo REACHED');
  assert.match(r.out, /^frame time: 20 ms from 42 frames \(the threshold is 1000 ms/m);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

test('a percentile over one frame is not a wedge, and does not stop the run', () => {
  // Run 47602158994: 4950 ms, three heads in a row, to the millisecond, on an app that had entered
  // main() and whose own logcat reported a 1028 ms worst frame. This test fails on the gate that
  // exited 3 on that number.
  const r = run(ONE_FRAME_4950, WINDOWS_OURS_ONLY, 'frame_gate; echo REACHED');
  assert.match(r.out, /^frame time: 4950 ms from 1 frames \(the threshold is 1000 ms, and a percentile is only a frame duration past 20 frames\)$/m);
  assert.match(r.out, /::warning::only 1 frame\(s\) in .*gfxinfo\.txt, so 4950 ms is a percentile over too few frames to be a frame duration; this is not a wedge on that number/);
  assert.doesNotMatch(r.out, /INVALID RUN/);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

test('the raw frame report is kept in the evidence directory', () => {
  const r = run(ONE_FRAME_4950, WINDOWS_OURS_ONLY, 'frame_gate');
  const raw = join(r.outdir, 'gfxinfo.txt');
  assert.ok(existsSync(raw), 'gfxinfo.txt must be written into the evidence directory');
  assert.match(readFileSync(raw, 'utf8'), /Total frames rendered: 1/);
  assert.match(readFileSync(raw, 'utf8'), /99th percentile: 4950ms/);
  // and the lines that produce the number are in the log beside it
  assert.match(r.out, /^  99th percentile: 4950ms$/m);
  assert.match(r.out, /^  Total frames rendered: 1$/m);
});

test('an ANR dialog in front marks the run invalid and names the dialog', () => {
  const r = run(HEALTHY, FOCUS_ANR, 'front_gate; echo REACHED');
  assert.match(r.out, /^INVALID RUN: an ANR dialog has the focus.*Application Not Responding: com\.google\.android\.apps\.nexuslauncher/m);
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /REACHED/);
});

test('an ANR dialog on screen is caught even when mCurrentFocus names the launcher activity', () => {
  // Run 47602158994: "Pixel Launcher isn't responding" was on screen, mCurrentFocus said the launcher
  // activity window, and the front gate passed. This test fails on that gate.
  const r = run(HEALTHY, FOCUS_LAUNCHER_WITH_ANR_ON_TOP, 'front_gate; echo REACHED');
  assert.match(r.out, /^not-responding dialog on screen: Window #7 Window\{2f1c8a1 u0 Application Not Responding/m);
  assert.match(r.out, /^INVALID RUN: a not-responding dialog is on screen/m);
  assert.equal(r.status, 3, r.out);
  assert.match(r.out, /REACHED/);
});

test('our own window in front passes the front gate', () => {
  const r = run(HEALTHY, WINDOWS_OURS_ONLY, 'front_gate; echo REACHED');
  assert.match(r.out, /^focused window: Window\{abc123 u0 dev\.ruu\.bridgedevice\/dev\.ruu\.app0\.MainActivity\}$/m);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

test('a platform that reports no frame time warns instead of pretending to know', () => {
  const r = run(NO_FRAMES, WINDOWS_OURS_ONLY, 'frame_gate; echo REACHED');
  assert.match(r.out, /^frame time: unmeasurable ms/m);
  assert.match(r.out, /::warning::the platform reported no frame time/);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

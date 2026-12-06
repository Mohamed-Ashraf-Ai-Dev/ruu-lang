// tools/ci-device-run.sh decides whether a device run can produce evidence at all. Run 47598421268
// reported twenty product failures against a frozen emulator: EGL frame times of 59980 ms, a Pixel
// Launcher ANR dialog holding the focus, and every assertion after the first read against that
// dialog. A run like that has to say so in one line and stop. These tests take the script's own
// functions - not a copy - and drive them with the dumpsys output a healthy and a wedged emulator
// actually print.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync } from 'node:fs';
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

const HEALTHY = `** Graphics info for pid 1234 [dev.ruu.bdev] **
Total frames rendered: 42
Janky frames: 3 (7.14%)
50th percentile: 4ms
90th percentile: 9ms
95th percentile: 12ms
99th percentile: 20ms
`;
const WEDGED = `** Graphics info for pid 1234 [dev.ruu.bdev] **
Total frames rendered: 4
50th percentile: 6778ms
90th percentile: 23221ms
95th percentile: 36778ms
99th percentile: 59980ms
`;
const NO_FRAMES = `** Graphics info for pid 1234 [dev.ruu.bdev] **
Total frames rendered: 0
`;

const FOCUS_OURS = '  mCurrentFocus=Window{abc123 u0 dev.ruu.bdev/dev.ruu.app0.MainActivity}\n';
const FOCUS_ANR = '  mCurrentFocus=Window{dff4ee0 u0 Application Not Responding: com.google.android.apps.nexuslauncher}\n';

function run(gfxinfo, focus, body) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  writeFileSync(join(d, 'gfx.txt'), gfxinfo);
  writeFileSync(join(d, 'win.txt'), focus);
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"dumpsys gfxinfo"*) cat ${JSON.stringify(join(d, 'gfx.txt'))} ;;
  *"dumpsys window"*) cat ${JSON.stringify(join(d, 'win.txt'))} ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `adb=${stub}`,
    'pkg=dev.ruu.bdev',
    `out=${out}`,
    'max_frame_ms=1000',
    extract('frame_time_ms'),
    extract('front_window'),
    extract('invalid_run'),
    extract('front_gate'),
    extract('frame_gate'),
    body,
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return { out: String(r.stdout) + String(r.stderr), status: r.status, dir: d };
}

test('a wedged emulator stops the run with INVALID RUN and the frame time in the first line', () => {
  const r = run(WEDGED, FOCUS_OURS, 'frame_gate; echo REACHED');
  assert.match(r.out, /^INVALID RUN: emulator frame time 59980 ms \(threshold 1000 ms\)$/m);
  assert.equal(r.status, 3, r.out);
  assert.doesNotMatch(r.out, /REACHED/);
  assert.match(readFileSync(join(r.dir, 'out/invalid-run.txt'), 'utf8'), /frame time: 59980 ms/);
});

test('a healthy emulator passes the frame gate and the run continues', () => {
  const r = run(HEALTHY, FOCUS_OURS, 'frame_gate; echo REACHED');
  assert.match(r.out, /^frame time: 20 ms \(the threshold is 1000 ms\)$/m);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

test('an ANR dialog in front stops the run and names the dialog', () => {
  const r = run(HEALTHY, FOCUS_ANR, 'front_gate; echo REACHED');
  assert.match(r.out, /^INVALID RUN: an ANR dialog has the focus.*Application Not Responding: com\.google\.android\.apps\.nexuslauncher/m);
  assert.equal(r.status, 3, r.out);
  assert.doesNotMatch(r.out, /REACHED/);
});

test('our own window in front passes the front gate', () => {
  const r = run(HEALTHY, FOCUS_OURS, 'front_gate; echo REACHED');
  assert.match(r.out, /^focused window: Window\{abc123 u0 dev\.ruu\.bdev\/dev\.ruu\.app0\.MainActivity\}$/m);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

test('a platform that reports no frame time warns instead of pretending to know', () => {
  const r = run(NO_FRAMES, FOCUS_OURS, 'frame_gate; echo REACHED');
  assert.match(r.out, /^frame time: unmeasurable ms/m);
  assert.match(r.out, /::warning::the platform reported no frame time/);
  assert.match(r.out, /REACHED/);
  assert.equal(r.status, 0, r.out);
});

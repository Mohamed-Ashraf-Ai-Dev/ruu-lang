// tools/device-tests-bridge.sh `no_shot` asserts that a stage which draws nothing leaves the screen
// alone. It used to compare ONE frame against a picture taken up to a minute earlier, and it gave two
// answers on two similar trees: run 48251688482 failed it on `camera` where dispatch 48246577310
// passed it, and the failing frame was not kept. These tests drive the script's own function, not a
// copy, with a fake `adb screencap` that plays back a scripted sequence of frames, so the settle rule
// is exercised in both directions: a frame caught mid-transition passes, a stage that really drew
// still fails (and keeps both pictures), and a screen that never settles fails by name.
//
// The same scripted transient is also run through the function as it stood on main before this change
// (embedded at the bottom), so it is shown to be the case that flipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-noshot-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extractFrom(script, name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist`);
  const end = script.indexOf('\n}\n', start);
  assert.ok(end > start, `${name}() must be a complete function`);
  return script.slice(start + 1, end + 3);
}

const OURS = `  * Task{1 #1 type=standard A=10123:dev.ruu.bridgedevice}
    mResumedActivity: ActivityRecord{abc u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity t1}
`;

// frames: the previous stage's picture, then what each successive screencap returns (the last one
// repeats forever, which is what a settled screen does).
function run(script, frames) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(out);
  frames.forEach((f, i) => writeFileSync(join(d, `f${i}.png`), f));
  writeFileSync(join(d, 'ds.txt'), OURS);
  writeFileSync(join(d, 'n'), '0');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"dumpsys activity activities"*) cat ${JSON.stringify(join(d, 'ds.txt'))} ;;
  *"exec-out screencap"*)
    n=$(cat ${JSON.stringify(join(d, 'n'))}); last=${frames.length - 1}
    k=$((n + 1)); [ "$k" -gt "$last" ] && k=$last
    cat ${JSON.stringify(d)}/f$k.png; echo $((n + 1)) > ${JSON.stringify(join(d, 'n'))} ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  // frame 0 is the previous stage's picture, already on disk as the last numbered shot
  writeFileSync(join(out, '05-back-counted.png'), frames[0]);
  const file = join(d, 't.sh');
  writeFileSync(file, [
    'set -uo pipefail',
    `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', `OUT=${out}`,
    'CHECKS=1; SECTION_CHECKS=0; FAILS=0; SKIPS=0; UNPROVEN=0',
    'say() { printf "%s\\n" "$*"; }',
    'pass() { CHECKS=$((CHECKS+1)); say "PASS  $*"; }',
    'sleep() { :; }',
    'get() { cat "${1:-}" 2>/dev/null; }',
    extractFrom(readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8'), 'top_activity'),
    extractFrom(readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8'), 'front_is_ours'),
    extractFrom(readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8'), 'fail_no_answer'),
    extractFrom(readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8'), 'fail'),
    extractFrom(script, 'no_shot'),
    'no_shot camera "the camera frames are pulled into files"; echo "FAILS=$FAILS CHECKS=$CHECKS"',
  ].join('\n'));
  const r = spawnSync('bash', [file], { encoding: 'utf8' });
  return { out: String(r.stdout) + String(r.stderr), out_dir: out };
}

const NEW = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const A = 'screen-A', B = 'screen-B (a transition frame)', C = 'screen-C (the stage drew)';

test('an unchanged screen passes at once, with no settle needed', () => {
  const r = run(NEW, [A, A]);
  assert.match(r.out, /^PASS {2}shot camera: .*the screen is unchanged/m);
  assert.match(r.out, /FAILS=0/);
});

test('a frame caught mid-transition that settles back to the previous picture passes, and says how long it took', () => {
  // A frame that differs, then two that are the previous picture again: the screen was not changed by
  // the stage, it was read at the wrong instant.
  const r = run(NEW, [A, B, A, A]);
  assert.match(r.out, /^PASS {2}shot camera: .*differed for a moment \(\d+ ms\) and settled back/m, r.out);
  assert.match(r.out, /FAILS=0/);
});

test('a stage that really drew still fails, and both pictures are kept', () => {
  // This is the control: the assertion must still be able to fail.
  const r = run(NEW, [A, B, C, C]);
  assert.match(r.out, /^FAIL {2}shot camera: the screen changed during a stage that does not draw .*settled on a picture that is not the previous stage's/m, r.out);
  assert.match(r.out, /FAILS=1/);
  assert.equal(readFileSync(join(r.out_dir, 'no-shot-failures/camera-before.png'), 'utf8'), A);
  assert.equal(readFileSync(join(r.out_dir, 'no-shot-failures/camera-after.png'), 'utf8'), C);
});

test('a screen that never settles fails by saying so, and keeps the last frames', () => {
  const frames = [A];
  for (let i = 0; i < 30; i++) frames.push(i % 2 ? B : C);
  const r = run(NEW, frames);
  assert.match(r.out, /^FAIL {2}shot camera: the screen was still changing after 10 s .*never settled/m, r.out);
  assert.ok(existsSync(join(r.out_dir, 'no-shot-failures/camera-after.png')));
});

test('the failure pictures do not become the "previous picture" of a later stage', () => {
  const r = run(NEW, [A, C, C]);
  assert.match(r.out, /FAILS=1/);
  // shot() and no_shot() read the newest *.png directly in OUT; the kept pictures live in a subdirectory.
  const direct = spawnSync('bash', ['-c', `ls ${JSON.stringify(r.out_dir)}/*.png`], { encoding: 'utf8' }).stdout.trim().split('\n');
  assert.deepEqual(direct.map((p) => p.split('/').pop()), ['05-back-counted.png']);
});

// The control on the control: the same scripted transient, run through no_shot as it stood on main at
// c8d608d4 (kept verbatim below, a single frame compared against the previous picture), must FAIL. If it
// passed there, this file would show nothing about the fix.
const OLD_NO_SHOT = String.raw`
no_shot() { # no_shot <name> <why this stage cannot change the screen>
  local name=$1 why=$2 prev probe
  if [ "\${CHECKS:-0}" -le "\${SECTION_CHECKS:-0}" ]; then
    fail "shot $name: this stage has not recorded a verdict yet, so a screenshot now would be the previous stage's screen"
    return 0
  fi
  prev=$(ls "$OUT"/*.png 2>/dev/null | tail -1)
  probe="$OUT/.probe.png"
  "$ADB" exec-out screencap -p > "$probe" 2>/dev/null || true
  if [ ! -s "$probe" ]; then
    fail "shot $name: the screen could not be read, so whether this stage changed it is unknown"
    rm -f "$probe"
    return 0
  fi
  if [ -n "$prev" ] && [ -s "$prev" ] && ! cmp -s "$probe" "$prev"; then
    fail "shot $name: the screen changed during a stage that does not draw ($why), so this stage is putting something on the display that the check did not expect"
    rm -f "$probe"
    return 0
  fi
  rm -f "$probe"
  pass "shot $name: no screenshot, because $why - the screen is unchanged, and the answers above are this stage's evidence"
}
`;

test('the transient case fails on the old single-frame check, so it is the case that changed', () => {
  const r = run(OLD_NO_SHOT, [A, B, A, A]);
  assert.match(r.out, /^FAIL {2}shot camera: the screen changed during a stage that does not draw/m, r.out);
});

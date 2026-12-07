// Two stages photograph another app's window: save_document photographs the SAF dialog, pick
// photographs the picker. The shot gate dismissed any foreign window holding focus before taking the
// picture, so on run 47800371376 it sent BACK to the picker itself ("focus: Window{9a98d50 ...
// PickActivity} had input focus; sending BACK once to dismiss it") and then reported that the screen
// never became one no earlier picture shows. The flag stops that, and these pins stop the flag from
// becoming "never dismiss anything": a stage without it must still get its foreign window dismissed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'ruu-shotev-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist`);
  const end = script.indexOf('\n}\n', start);
  return script.slice(start + 1, end + 3);
}

const FOREIGN = `  mCurrentFocus=Window{9a98d50 u0 com.google.android.documentsui/com.android.documentsui.picker.PickActivity}
`;
const OURS = `  mCurrentFocus=Window{45cc945 u0 dev.ruu.bridgedevice/dev.ruu.app0.MainActivity}
`;

// One stub adb for both pins: dumpsys answers the foreign window, BACK is recorded to a file, and
// screencap writes a fixed picture so no_shot's comparison has something stable to read.
function harness(body, { png, ours } = {}) {
  const d = mkdtempSync(join(dir, 'h-'));
  const out = join(d, 'out');
  mkdirSync(out);
  if (png) writeFileSync(join(out, '05-pick.png'), png);
  const back = join(d, 'back-sent');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"dumpsys activity activities"*) cat ${JSON.stringify(join(d, 'ds.txt'))} ;;
  *"input keyevent KEYCODE_BACK"*) : > ${JSON.stringify(back)} ;;
  *"screencap -p"*) printf '%s' ${JSON.stringify(png || 'PNG')} ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  writeFileSync(join(d, 'ds.txt'), ours ? OURS : FOREIGN);
  const f = join(d, 't.sh');
  writeFileSync(f, ['set -uo pipefail', `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', `OUT=${out}`,
    'CHECKS=0; FAILS=0; SKIPS=0; UNPROVEN=0; VERDICTS=1; SECTION_VERDICTS=0',
    'say() { printf "%s\\n" "$*"; }',
    'pass() { VERDICTS=$((VERDICTS+1)); say "PASS  $*"; }',
    'fail() { CHECKS=$((CHECKS+1)); FAILS=$((FAILS+1)); say "FAIL  $*"; }',
    extract('focused_window'), extract('ensure_focus'), extract('section'), extract('no_shot'),
    body,
    `echo "back=$( [ -f ${JSON.stringify(back)} ] && echo sent || echo none )"`,
  ].join('\n'));
  const r = spawnSync('bash', [f], { encoding: 'utf8' });
  return String(r.stdout) + String(r.stderr);
}

test('a stage without the flag still dismisses the foreign window (the flag is not "never dismiss")', () => {
  const o = harness('ensure_focus shot; echo "rc=$?"');
  assert.match(o, /focus: Window\{9a98d50 .*PickActivity\} had input focus; sending BACK once to dismiss it/);
  assert.match(o, /back=sent/);
});

test('a stage whose evidence is the foreign window leaves it alone and says so', () => {
  const o = harness('STAGE_EVIDENCE_FOREIGN=1; ensure_focus shot; echo "rc=$?"');
  assert.match(o, /focus: Window\{9a98d50 .*PickActivity\} is this stage's evidence, so it is not dismissed/);
  assert.match(o, /back=none/);
  assert.match(o, /rc=0/);
});

test('the flag does not survive into the next stage', () => {
  const o = harness('STAGE_EVIDENCE_FOREIGN=1; section "next"; echo "flag=${STAGE_EVIDENCE_FOREIGN:-unset}"');
  assert.match(o, /flag=0/);
});

test('link declares a no_shot and it reads as a pass with its reason', () => {
  const png = 'BLACK-SCREEN';
  const o = harness('no_shot link "a deep link writes files/link.txt and draws nothing of its own"', { png, ours: true });
  assert.match(o, /PASS {2}shot link: no screenshot, because a deep link writes files\/link\.txt and draws nothing of its own/);
  assert.doesNotMatch(o, /^FAIL/m, o);
});

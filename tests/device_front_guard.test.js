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
    'say() { printf "%s\\n" "$*"; }',
    extract('top_activity'),
    extract('front_is_ours'),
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

test('a failure while another activity is in front is a SKIP that names it, not a product bug', () => {
  const r = harness(PICKER, 'fail "camera: open (timeout)"; echo "FAILS=$FAILS SKIPS=$SKIPS"');
  assert.match(r.out, /^SKIP {2}camera: open \(timeout\) \(not dev\.ruu\.bridgedevice in front: com\.android\.documentsui\/\.picker\.PickActivity\)/m);
  assert.match(r.out, /FAILS=0 SKIPS=1/);
});

// A function that calls itself by its own name is the one bug the checks above cannot see: they
// extract a function and run it, so a header that recursed would only show up on a device, as a
// script that died before printing a single line. It did: section() was written as
// `section() { section "$*"; ... }`, which segfaults bash at the first header.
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
  const recursive = [...bodies].filter(([name, body]) =>
    body.some((line) => new RegExp(`(^|[^\\w-])${name}(\\s|$)`).test(line)));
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

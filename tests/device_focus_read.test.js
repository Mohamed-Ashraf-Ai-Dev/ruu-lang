// focused_window() decides whether a red is "another window was in front". It used to be the first
// mCurrentFocus line of `dumpsys window`, which read the launcher in all 32 "input focus is elsewhere"
// lines of run 47792304857 while the activity dump taken at one of those failures named our activity
// in every field. It now reads the field by name from `dumpsys activity activities`.
//
// The fixtures are dumps the device printed, copied byte for byte from device-run evidence, not
// written here. Pinned both ways: ours is focused, a foreign live window is not, a transition (null)
// is empty. A stub `dumpsys window` that records any call proves the reader never touches the
// document with the extra sections.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = readFileSync(join(root, 'tools/device-tests-bridge.sh'), 'utf8');
const fx = (n) => join(root, 'tests/fixtures/focus', n);
const dir = mkdtempSync(join(tmpdir(), 'ruu-focus-'));
test.after(() => { if (!process.env.KEEP_FIXTURE_DIR) rmSync(dir, { recursive: true, force: true }); });

function extract(name) {
  const start = script.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name}() must exist`);
  const end = script.indexOf('\n}\n', start);
  return script.slice(start + 1, end + 3);
}

function read(dumpFile) {
  const d = mkdtempSync(join(dir, 'f-'));
  const called = join(d, 'window-called');
  const stub = join(d, 'adb');
  writeFileSync(stub, `#!/bin/bash
case "$*" in
  *"dumpsys activity activities"*) cat ${JSON.stringify(dumpFile)} ;;
  *"dumpsys window"*) : > ${JSON.stringify(called)}; echo 'mCurrentFocus=Window{6a67851 u0 com.google.android.apps.nexuslauncher/NexusLauncherActivity}' ;;
esac
exit 0
`);
  chmodSync(stub, 0o755);
  const f = join(d, 't.sh');
  writeFileSync(f, ['set -uo pipefail', `ADB=${stub}`, 'PKG=dev.ruu.bridgedevice', extract('focused_window'), 'printf "[%s]" "$(focused_window)"'].join('\n'));
  const r = spawnSync('bash', [f], { encoding: 'utf8' });
  return { out: String(r.stdout), windowCalled: existsSync(called) };
}

test('a dump whose live window is ours reads as ours, and `dumpsys window` is never read', () => {
  const r = read(fx('ours-run47779697399-fail-01.txt'));
  assert.match(r.out, /^\[Window\{[0-9a-f]+ u0 dev\.ruu\.bridgedevice\/dev\.ruu\.app0\.MainActivity\}\]$/);
  assert.equal(r.windowCalled, false);
});

test('a dump whose live window is another app reads as that app, so the guard still fires', () => {
  const r = read(fx('settings-run47779697399-activities.txt'));
  assert.match(r.out, /^\[Window\{[0-9a-f]+ u0 com\.android\.settings\/com\.android\.settings\.Settings\}\]$/);
  assert.equal(r.windowCalled, false);
});

test('mCurrentFocus=null (a transition) reads as empty, not as a window', () => {
  const r = read(fx('picker-null-run47780058849-fail-01.txt'));
  assert.equal(r.out, '[]');
});

test('the old first-match reader is kept only for the probe: no verdict function calls it', () => {
  const calls = script.split('\n').filter((l) => /focused_window_first_match/.test(l) && !/^focused_window_first_match\(\)/.test(l) && !/^\s*#/.test(l));
  assert.deepEqual(calls, [], 'only focus_probe may print the old read, and it greps the dump itself');
});

test('top_activity reads topResumedActivity by name, from real dumps', () => {
  const run = (file) => {
    const d = mkdtempSync(join(dir, 'ta-'));
    const stub = join(d, 'adb');
    writeFileSync(stub, `#!/bin/bash\ncase "$*" in *"dumpsys activity activities"*) cat ${JSON.stringify(file)} ;; esac\nexit 0\n`);
    chmodSync(stub, 0o755);
    const f = join(d, 't.sh');
    writeFileSync(f, ['set -uo pipefail', `ADB=${stub}`, extract('top_activity'), 'printf "[%s]" "$(top_activity)"'].join('\n'));
    return String(spawnSync('bash', [f], { encoding: 'utf8' }).stdout);
  };
  assert.equal(run(fx('ours-run47779697399-fail-01.txt')), '[dev.ruu.bridgedevice/dev.ruu.app0.MainActivity]');
  assert.equal(run(fx('settings-run47779697399-activities.txt')), '[com.android.settings/.Settings]');
  assert.equal(run(fx('picker-null-run47780058849-fail-01.txt')), '[com.google.android.documentsui/com.android.documentsui.picker.PickActivity]');
});

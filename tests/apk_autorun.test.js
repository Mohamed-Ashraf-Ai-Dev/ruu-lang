// The emulator driver must never depend on a tap coordinate. The wrapper's report gate puts its
// three buttons at the bottom of a screen whose height follows the last run's log, so a tap by y
// is a guess: a run that hit the report's text instead of "3. Run the program" photographed an
// unchanged menu three times and reported nothing. The stage is chosen by an intent extra now.
// This test guards the two halves of that: the app reads the extra, and the driver passes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const activity = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');
const emuPath = join(root, 'tools/emu.sh');

test('the wrapper starts a stage from an intent extra', () => {
  assert.match(activity, /getStringExtra\("ruu_mode"\)/, 'the activity must read ruu_mode');
  assert.match(activity, /getBooleanExtra\("autorun"/, 'autorun must work as the short form');
  assert.match(activity, /note\("autorun " \+ auto\)/, 'the stage it chose must be in logcat');
  for (const call of ['startProgram()', 'startSurfaceOnly()', 'startLibraryOnly()']) {
    assert.ok(activity.includes(call), `the autorun path must reach ${call}`);
  }
  // The gate must still be what runs when no extra is given: a manual launch keeps its buttons.
  assert.match(activity, /if \(auto == null\) \{\s*note\("showing the report screen"\);\s*showReportGate\(/,
    'no extra must still show the report gate');
});

test('the emulator driver starts each stage by extra, not by tapping', () => {
  const emu = readFileSync(emuPath, 'utf8');
  assert.match(emu, /--es ruu_mode "\$mode"/, 'the launch must pass the mode');
  assert.match(emu, /wait_for_log "\$pkg" "autorun \$mode"/, 'the driver must wait for the stage marker');
  // tap_label may only appear in the fallback branch, after the marker check failed.
  const marker = emu.indexOf('autorun $mode');
  assert.ok(marker > 0, 'the driver must wait on the autorun marker');
  const firstTap = emu.indexOf('tap_label "');
  assert.ok(firstTap > marker, 'a tap may only be used after the marker check');
  const fallback = emu.slice(marker, firstTap);
  assert.match(fallback, /--es ruu_mode/, 'the fallback must name the extra that was ignored');
  assert.match(fallback, /was ignored|were ignored/, 'the fallback must say the extra was ignored');
});

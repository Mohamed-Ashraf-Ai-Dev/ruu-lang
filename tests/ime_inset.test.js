// The soft keyboard, on both sides of the wrapper.
//
// A typing Ruu app drew under the keyboard: the wrapper applied the system-bar insets as padding but
// never asked for WindowInsets.Type.ime(), so on API 30+ (where an edge-to-edge window is not
// resized for the keyboard) the surface stayed full height and the keyboard sat on top of it.
//
// Two rows here. The source row holds the listener to asking for the keyboard inset - it is the row
// that goes red if someone removes it. The behaviour row drives the reading side: a program sees a
// shorter surface and a bottom inset when the keyboard is up, so a field can be laid out above it.
// What these cannot prove: that a real keyboard produces that file. That needs a device run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const activity = readFileSync(join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'), 'utf8');

test('the inset listener asks for the keyboard inset and applies it as padding', () => {
  const setup = activity.slice(activity.indexOf('private void setupInsets'), activity.indexOf('private int insL'));
  assert.match(setup, /WindowInsets\.Type\.ime\(\)/, 'setupInsets must request the IME inset, or the keyboard never shrinks the surface');
  assert.match(setup, /setPadding\(l, t, r, b\)/, 'the insets it reads must still be applied to the root');
});

test('a program sees the keyboard as a shorter surface and a bottom inset', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-ime-'));
  // Keyboard down: full height, no bottom inset.
  writeFileSync(join(d, 'screen.txt'), '0 0 360 640 0 0 0 48 0\n');
  const down = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle/screen_ime.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(down.status, 0, String(down.stdout) + String(down.stderr));
  assert.match(down.stdout, /^area=360x640$/m);
  assert.match(down.stdout, /^insets=0,0,0,48$/m, 'the navigation bar alone');

  // Keyboard up: the surface is shorter by the keyboard, and the bottom inset says by how much.
  writeFileSync(join(d, 'screen.txt'), '0 0 360 328 0 0 0 360 1\n');
  const up = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(root, 'tests/lifecycle/screen_ime.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(up.status, 0, String(up.stdout) + String(up.stderr));
  assert.match(up.stdout, /^area=360x328$/m, 'the surface shrank by the keyboard height');
  assert.match(up.stdout, /^insets=0,0,0,360$/m, 'and a full-bleed build is told how much to keep clear of');
});

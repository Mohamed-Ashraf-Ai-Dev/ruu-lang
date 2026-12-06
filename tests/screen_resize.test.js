// The surface-size event (screen::poll) on the interpreter, with the wrapper's files/screen.txt
// stand-in. The wrapper republishes that file from the SurfaceView's layout listener, so a rotation
// is a new width and height in it; poll() is what turns that into an event the program can act on.
// What it cannot prove: that a rotation actually produces a new screen.txt and does not restart the
// activity (manifest + wrapper + device).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');

test('a rotation is one size event, and the size the program started with is not one', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-resize-'));
  writeFileSync(join(d, 'screen.txt'), '0 0 360 640 0 0 0 0 0\n');
  const r = spawnSync(process.execPath, [ruu, 'run', join(root, 'tests/lifecycle/screen_resize.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = r.stdout;
  assert.match(out, /^area=360x640$/m);
  assert.match(out, /^poll0=none$/m, 'the startup size is the baseline, not a resize');
  assert.match(out, /^poll0b=none$/m);
  assert.match(out, /^poll1=640x360$/m, 'portrait to landscape');
  assert.match(out, /^poll1b=none$/m, 'one event per change, not one per frame');
  assert.match(out, /^poll2=360x640$/m, 'and back again');
});

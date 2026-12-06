// The orientation event (screen::rotation) and the runtime lock, on the interpreter, with
// files/screen.txt standing in for the wrapper's published surface.
//
// What this cannot prove: that setRequestedOrientation reaches the activity, that the activity is
// laid out again, and that the program is not restarted by it. Those need the wrapper and a device;
// tools/device-tests-lifecycle.sh has the in-app rotation for them and says so in its own output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');

test('a rotation is one orientation event, and a name that is not an orientation is refused', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-orient-'));
  writeFileSync(join(d, 'screen.txt'), '0 0 360 640 0 0 0 0 0\n');
  const r = spawnSync(process.execPath, [ruu, 'run', join(root, 'tests/lifecycle/screen_orientation.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = r.stdout;
  assert.match(out, /^o0=portrait$/m, 'a taller surface is portrait');
  assert.match(out, /^r0=none$/m, 'the startup orientation is the baseline, not a rotation');
  assert.match(out, /^r0b=none$/m);
  assert.match(out, /^o1=landscape$/m);
  assert.match(out, /^r1=landscape 640x360$/m, 'the event carries the new orientation and the size with it');
  assert.match(out, /^r1b=none$/m, 'one event per change, not one per frame');
  assert.match(out, /^r2=portrait 360x640$/m, 'and back again');
  // The two edges are independent: poll() reporting a size must not eat rotation()'s event.
  assert.match(out, /^pollbase=none$/m, 'poll takes its baseline on its first call');
  assert.match(out, /^poll=640x360$/m);
  assert.match(out, /^r3=landscape 640x360$/m, 'rotation() still had its own event after poll() consumed the size');
  assert.match(out, /^o4=square$/m, 'Android has a third orientation and this reports it rather than rounding it');
  assert.match(out, /^bad=screen::bad_orientation$/m, 'a name that is not an orientation is refused here, not sent to the platform');
});

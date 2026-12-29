// The messenger's tap, on the host: the hit test finds the widget the finger landed on, and the
// state machine acts on that widget and no other. This is the half of a device tap that a device
// run cannot separate from touch delivery - and the fixture that proves it,
// examples/msgapp/host_tap.ruu, existed with no test, no tool and no workflow running it. That is
// how a device lane spent its runs reporting "expected screen=1 after the tap" without anyone
// knowing whether the app's hit test or the wrapper's delivery was wrong.
//
// What this proves: the three taps the screens depend on move the state machine, and a tap on
// empty space changes nothing. What it does not prove: that a finger's event reaches the app on a
// device. That stays the emulator lane's job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const repo = fileURLToPath(new URL('..', import.meta.url));
const ruu = join(repo, 'bin/ruu.js');
const fixture = join(repo, 'examples/msgapp/host_tap.ruu');

test('the messenger taps on the host: the hit test and the state machine agree', () => {
  // --cap=env because the app reads its own configuration through os::env on the way up.
  const r = spawnSync(process.execPath, ['--no-warnings', ruu, 'run', fixture, '--cap=env'],
    { encoding: 'utf8', cwd: repo, timeout: 180000 });
  assert.equal(r.status, 0, (r.stderr || '') + (r.stdout || ''));
  const out = r.stdout;
  assert.match(out, /^start screen=0$/m, out);
  assert.match(out, /^tap invite: ok screen=1$/m, out);
  assert.match(out, /^tap approve: ok status=approved/m, out);
  assert.match(out, /^tap send: ok status=sent/m, out);
  assert.match(out, /^empty space hit=0 effect=false$/m, out);
  // A miss, a tap that found its widget but did nothing, and a widget that is not in the tree are
  // the three ways this can fail, and each prints its own sentence. None of them may appear.
  assert.doesNotMatch(out, /miss:|no effect:|not found:/, out);
});

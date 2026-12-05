// Host test of compiler/stdruu/touch.ruu against a stand-in for the wrapper's channel event
// inbox. Verifies the Ruu side of the protocol only; the real Java wrapper must be run on a
// device. The event file carries the exact lines MainActivity's touch handler now emits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
test('touch gestures over the channel event inbox', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-touch-'));
  // Empty to start with: the events below are appended by the program itself, the way the wrapper
  // appends them while the app runs (a pre-filled inbox is what a stale log from a previous session
  // looks like, and channel::poll treats it as one).
  writeFileSync(join(d, 'chan_evt.txt'), '');
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./android_touch/gestures.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', '--fs-open', '--cap=env'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync(join(d, 'p', 'program'), [], { env: { ...process.env, GFX_DIR: d } });
  const out = String(r.stdout);
  assert.match(out, /warm=0/);            // the baseline poll sees nothing
  assert.match(out, /n=5/);
  assert.match(out, /e0 down 100 200/);
  assert.match(out, /e1 move/);
  assert.match(out, /e2 up 400 500 v=1200,-300/);
  assert.match(out, /swipe=right/);        // 1200 px/s horizontal beats the 1000 threshold
  assert.match(out, /swipe-slow=\n/);      // below a 5000 px/s threshold: no direction
  assert.match(out, /tap=true/);           // press moved 54px from the down point, under slop 100
  assert.match(out, /tap-strict=false/);   // 54px is over a 20px slop
  assert.match(out, /down=false/);         // released, then cancelled
  assert.match(out, /again=0/);            // consumed events are not replayed
});

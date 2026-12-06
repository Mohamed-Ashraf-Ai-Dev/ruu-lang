// Multi-touch in compiler/stdruu/touch.ruu, on the interpreter with a stand-in for the wrapper's
// event file. The wrapper appends its events while the app runs, so the test program appends them
// too (a pre-filled inbox is what a stale log from a previous session looks like: channel::poll
// ignores it, which is the documented behaviour).
//
// What this proves: the Ruu side of the protocol - pointer ids kept apart, pinch and rotate from the
// two-finger reference, and the single-pointer API returning exactly what it returned before.
// What it cannot prove: that Android hands the wrapper the pointer ids (that is the wrapper's Java,
// and a device test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');

test('the multi-pointer path, with the single-pointer API unchanged', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-multi-'));
  writeFileSync(join(d, 'chan_evt.txt'), '');
  const r = spawnSync(process.execPath, [ruu, 'run', join(root, 'tests/lifecycle/touch_multi.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = r.stdout;
  assert.match(out, /^warm=0$/m);
  // Two fingers are two pointers, and the second finger is a "down" of its own, not a move of the first.
  assert.match(out, /^ptrs=3$/m);
  assert.match(out, /^p 0 down 100,200$/m);
  assert.match(out, /^p 1 down 300,200$/m);
  assert.match(out, /^p 1 move 400,200$/m);
  assert.match(out, /^count=2$/m);
  assert.match(out, /^ids=\[0, 1\]$/m);
  assert.match(out, /^spread=300$/m);
  assert.match(out, /^pinch=1\.5$/m);          // 200px apart at the second down, 300px now
  assert.match(out, /^rot=0\.0$/m);
  assert.match(out, /^centroid=250,200$/m);
  // Lifting one finger ends the two-finger gesture and keeps the other one tracked.
  assert.match(out, /^after-up-events=0 count=1 pinch=1\.0$/m);
  assert.match(out, /^after-both-up count=0$/m);
  // The single-pointer events still arrive, one per event, and are not duplicated by the pointer path.
  assert.match(out, /^single=3 down move up$/m);
  assert.match(out, /^single-tap=true$/m);
  assert.match(out, /^single-ptrs=0$/m);
  assert.equal(readFileSync(join(d, 'chan_evt.txt'), 'utf8').split('\n').filter(Boolean).length, 8);
});

// The screen stack, the back-button file protocol and deep links, on the interpreter with a
// stand-in for the wrapper's files. This is the Ruu side of the contract:
//   files/back.txt        a monotonic count of back presses
//   files/back_handled.txt  written by the router, so the wrapper routes back to Ruu
//   files/link.txt        "<seq> <uri>", seq 1 for the uri the app was opened with
// What it cannot prove: that Android calls onBackPressed and onNewIntent at all (wrapper Java), and
// that the activity really is singleTop (the manifest, and a device).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');

test('the screen stack, back presses, and links', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-router-'));
  writeFileSync(join(d, 'link.txt'), '1 ruudemo://open/detail?x=1\n');
  const r = spawnSync(process.execPath, [ruu, 'run', join(root, 'tests/lifecycle/router_stack.ruu'), '--fs-open', '--cap=env'],
    { env: { ...process.env, GFX_DIR: d }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const out = r.stdout;

  // The link the app was opened with, once.
  assert.match(out, /^init-link=ruudemo:\/\/open\/detail\?x=1$/m);
  assert.match(out, /^init-link-again=$/m);

  // The stack itself.
  assert.match(out, /^empty-top=\[\] depth=0$/m);
  assert.match(out, /^empty-pop=false$/m);
  assert.match(out, /^own-back=1$/m, 'the router told the wrapper it handles back');
  assert.match(out, /^top=detail arg=7 depth=2$/m);
  assert.match(out, /^names=\[home, detail, settings\] is=true$/m);
  assert.match(out, /^replace: top=edit arg=9 depth=3 names=\[home, detail, edit\]$/m);

  // One back press is consumed once.
  assert.match(out, /^press0=false$/m);
  assert.match(out, /^press1=true$/m);
  assert.match(out, /^press1-again=false$/m);

  // Each press pops one screen; the press on an empty stack tells the program to stop.
  assert.match(out, /^handle1=true top=edit depth=3$/m);
  assert.match(out, /^handle2=true depth=2$/m);
  assert.match(out, /^handle3=true depth=1 top=\[home\]$/m);
  assert.match(out, /^handle4=true depth=0$/m);
  assert.match(out, /^handle5=false$/m);

  // A link that arrives while the app is running, once.
  assert.match(out, /^link2=\[ruudemo:\/\/open\/detail\?id=5\]$/m);
  assert.match(out, /^link2-again=\[\]$/m);

  // The marker is on disk, so a wrapper that reads it will route back instead of finishing.
  assert.ok(existsSync(join(d, 'back_handled.txt')));
  assert.equal(readFileSync(join(d, 'back_handled.txt'), 'utf8'), '1');
});

// kit_demo_runs: the kit demo is EXECUTED, not only compiled.
//
// The demo is built by the release workflow on every gate and was never run by anything, so its own
// selftest crashed on the first line that touched a child and nothing noticed: it printed
// `content.children[15].children[0].rect.x`, and children[15] is the twelfth "Item" button - a
// button has no children - while the row the line means is at 16. A build line in a workflow is not
// a test of a program; this runs the binary and requires it to get past its selftest.
//
// THE PASS CONDITION IS NOT "IT EXITED 0". The demo draws a frame and then waits for input, so a
// healthy run is still going when the harness stops it - and "still running" alone would pass for a
// hang. What a healthy run does that a crashed one cannot is PRINT the lines after the selftest, so
// that is what this asserts, with stdout line-buffered through stdbuf because a killed process does
// not flush a block buffer. Red on the tree before the index fix, where the run stops after
// `toggle=` and prints a runtime error instead.
//
// WHICH LANE RUNS THIS, so nobody has to ask whether it is decoration: the six `test lane N of 6`
// jobs in ci.yml. Each installs zig, builds fb/shim_env.c into libshimenv.a and exports RUU_ZIG and
// RUU_SHIMENV, then runs its share of tests/*.test.js - computed by tools/test-lanes.mjs from the
// directory, so a new file is in a lane without being listed anywhere - and then a per-lane skip
// gate. That gate treats a skip naming an unset environment variable as a FAILURE in CI, not a
// skip, so this test either runs in the lane or the lane goes red: it cannot quietly stop covering
// the demo the way the workflow's build line did.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();

test('kit demo: the program runs past its selftest, not only compiles', { skip: (!ZIG || !SHIM || !existsSync(SHIM)) && 'set RUU_ZIG', timeout: 180000 }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitdemo-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const app = new URL('../examples/kit-demo', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', join(app, 'kitdemo.ruu'), '-o', join(d, 'p'), '--backend=llvm',
    `--link=${SHIM}`, '--cap=env', '--cap=args', '--module-root=compiler/stdruu',
    '--module-root=engine/gpu', `--module-root=${app}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const r = spawnSync('stdbuf', ['-oL', join(d, 'p', 'program')], {
    encoding: 'utf8', timeout: 8000,
    env: { ...process.env, RUU_FRAMES: '2', SHIM_W: '1080', SHIM_H: '2400' },
  });
  const out = String(r.stdout ?? '') + String(r.stderr ?? '');
  assert.doesNotMatch(out, /runtime error/, 'the demo hit a runtime error:\n' + out);
  assert.match(out, /rtl_x=\d+ ar_rtl=true/, 'the demo never reached the line after its selftest:\n' + out);
  assert.match(out, /off_after_drag=/, 'the demo never reached its drag check:\n' + out);
});

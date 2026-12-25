// dp() is design units, px() is device pixels, and at the 360 grid they agree with the old fixed()
// so nothing that already works changes meaning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/dp_px.ruu', import.meta.url).pathname;

test('kit: dp scales with the surface and px does not', () => {
  const r = spawnSync('node', [ruu, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const o = String(r.stdout);
  assert.match(o, /at360 dp48=48 px52=52 fixed52=52/);
  assert.match(o, /at1080 dp48=144 px52=52 fixed52=52/);
  // 48 dp at k3 is 144 device px, which is the Android touch-target floor; the row that reaches
  // layout is that tall, so the number is not just arithmetic on a struct.
  assert.match(o, /row_h=144/);
});

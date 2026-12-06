import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The host shim must be able to model the device's surface contract, or a host preview cannot
// catch the bug that shipped: kit-demo read ruu_gfx_width() before the surface was up, got 0 on
// the phone (the EGL surface size only exists after bring-up), clamped it to 360 and presented
// 1:1 in the left third of a 1080-wide screen, while the shim's unconditional SHIM_W made the
// same code look correct on the host.
//
// SHIM_LATE_SURFACE=1 makes the shim report 0 until the surface is up (ruu_gfx_ready, or the
// lazy bring-up inside blit/swap), which is what a phone does. This test pins that contract.
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-surface-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the host shim reports no surface size until the surface is up (SHIM_LATE_SURFACE=1)', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const app = join(dir, 'size.ruu');
  writeFileSync(app, `extern "C" fn ruu_gfx_ready() -> int64;
extern "C" fn ruu_gfx_width() -> int64;
extern "C" fn ruu_gfx_height() -> int64;
fn main() {
  let bw = unsafe { ruu_gfx_width() };
  let bh = unsafe { ruu_gfx_height() };
  let up = unsafe { ruu_gfx_ready() };
  let aw = unsafe { ruu_gfx_width() };
  let ah = unsafe { ruu_gfx_height() };
  print(to_string(bw) + "x" + to_string(bh) + " up=" + to_string(up) + " " + to_string(aw) + "x" + to_string(ah));
}
`);
  const out = join(dir, 'build');
  const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const late = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_LATE_SURFACE: '1', SHIM_W: '1080', SHIM_H: '2400' }, timeout: 20000 });
  assert.equal(late.status, 0, late.stderr);
  assert.equal(late.stdout.trim(), '0x0 up=1 1080x2400', 'before bring-up the surface has no size, after it the real one');
  // Without the flag the shim keeps its old behaviour, so existing host programs and anchors are untouched.
  const eager = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, timeout: 20000 });
  assert.equal(eager.status, 0, eager.stderr);
  assert.equal(eager.stdout.trim(), '1080x2400 up=1 1080x2400');
});

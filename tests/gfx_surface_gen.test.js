// A program that draws on a SurfaceView must repaint when the wrapper hands it a new surface (a
// resize or an inset change recreates the window and its content is gone). The app cannot learn
// that from ruu_gfx_ready(): ready() brings the surface up itself, so a poll of it always answers
// 1 and the "it was down" edge never happens. That is why the GPU demo's repaint branch never ran
// and a recreated window came back showing the previous frame. The runtime now counts surface
// changes; this pins the contract on the host shim (same semantics as the device runtime).
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-surfgen-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false;

test('the surface generation changes on every surface change and not on a ready() poll', { skip }, () => {
  const app = join(dir, 'gen.ruu');
  writeFileSync(app, `extern "C" fn ruu_gfx_ready() -> int64;
extern "C" fn ruu_gfx_surface_gen() -> int64;
extern "C" fn ruu_gfx_set_surface(env: int64, surf: int64);
extern "C" fn ruu_gfx_surface_sets() -> int64;
extern "C" fn ruu_gfx_surface_wins() -> int64;
fn main() {
  let g0 = unsafe { ruu_gfx_surface_gen() };
  let r1 = unsafe { ruu_gfx_ready() };
  let r2 = unsafe { ruu_gfx_ready() };
  let g1 = unsafe { ruu_gfx_surface_gen() };
  print("ready=" + to_string(r1) + to_string(r2) + " gen_same_after_ready=" + to_string(g1 == g0));
  unsafe { ruu_gfx_set_surface(0, 0) };
  let g2 = unsafe { ruu_gfx_surface_gen() };
  unsafe { ruu_gfx_set_surface(0, 1) };
  let g3 = unsafe { ruu_gfx_surface_gen() };
  // A null handover is not a surface change a program can repaint for: counting it made one pause and
  // resume look like two new windows (run 48647457192: gens 2 and 3 for a null and a window, both
  // 1080x2063). The generation moves for the window and only the window, and the counters say which of
  // the two calls it was.
  print("gen_null_same=" + to_string(g2 == g1) + " gen_new_plus_one=" + to_string(g3 == g2 + 1)
        + " sets=" + to_string(unsafe { ruu_gfx_surface_sets() }) + " wins=" + to_string(unsafe { ruu_gfx_surface_wins() }));
  // the shape the demo's repaint loop uses: keep the generation from the last frame, and redraw
  // when a later poll sees a different one
  var seen = g3;
  var repaints: int64 = 0;
  unsafe { ruu_gfx_set_surface(0, 0) };
  unsafe { ruu_gfx_set_surface(0, 1) };
  if unsafe { ruu_gfx_ready() } != 0 {
    let now = unsafe { ruu_gfx_surface_gen() };
    if now != seen { seen = now; repaints += 1; }
  }
  print("repaints=" + to_string(repaints));
}
`);
  const out = join(dir, 'build');
  const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', `--link=${shim}`, '--android-gfx', `--out=${out}`], { encoding: 'utf8', env: process.env });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ready=11 gen_same_after_ready=true/);
  // The shim starts with one window handed in by nothing, so sets and wins are counted from zero here:
  // two calls, one of them a window, is sets=2 wins=1.
  assert.match(r.stdout, /gen_null_same=true gen_new_plus_one=true sets=2 wins=1/);
  assert.match(r.stdout, /repaints=1/, 'a recreated surface repaints once, and only once');
});

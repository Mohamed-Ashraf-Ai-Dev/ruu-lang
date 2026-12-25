import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostShim } from './_shim.js';

// A CANVAS THAT CAN BE CREATED AND NEVER FREED IS A HOLE, and this is the test that closes it.
//
// The seam has had ruu_gfx_fb_free since the surface table arrived: fb/shim_env.c for the host,
// compiler/backend/llvm.js for the device. Nothing in Ruu could reach it, so a program that makes a
// canvas in a loop leaked a whole surface per canvas - mawaqit's frame loop made one per frame and
// leaked 9.8 MB of surface every frame it drew. A free that exists in the machine and not in the
// language is a bug in the language, and this pins the three things a free has to be worth having:
//
//   1. THE SLOT COMES BACK. The seam hands the freed id to the next new_canvas, which is what makes
//      a loop that frees what it creates bounded instead of a leak with extra steps.
//   2. A FREED CANVAS DRAWS NOTHING. That is not tidiness: the id it used to hold now belongs to
//      another canvas, so a stale write through it would paint into a surface somebody else is
//      using. The program below draws into the freed canvas after the next one has taken the slot
//      and reads the live canvas back, which is the only way to see the difference.
//   3. FREEING TWICE IS A NO-OP, not a double free of the surface the second canvas now owns.
const ZIG = process.env.RUU_ZIG;
// The host shim the way every other gfx suite takes it: RUU_SHIMENV when it names a file, and
// otherwise built here from fb/shim_env.c with the zig the llvm backend already uses.
const SHIM = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-canvas-free-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import gfx;
fn main() {
  var a = gfx::new_canvas(64, 64);
  let id_a = a.fb;
  gfx::clear(&mut a, gfx::rgb(0, 0, 0));
  gfx::fill_rect(&mut a, 4, 4, 32, 32, gfx::rgb(255, 0, 0));
  gfx::free_canvas(&mut a);
  let stale_read = gfx::px_get(&a, 10, 10);
  var b = gfx::new_canvas(64, 64);
  let id_b = b.fb;
  gfx::clear(&mut b, gfx::rgb(0, 0, 0));
  gfx::fill_rect(&mut b, 4, 4, 16, 16, gfx::rgb(0, 255, 0));
  // Through the canvas that was freed, into the surface b now owns. Nothing may land.
  gfx::fill_rect(&mut a, 0, 0, 64, 64, gfx::rgb(9, 9, 9));
  gfx::px_set(&mut a, 8, 8, gfx::rgb(9, 9, 9));
  gfx::plot(&mut a, 9, 9, gfx::rgb(9, 9, 9), 255);
  gfx::blend_span(&mut a, 0, 8, 64, gfx::rgba(9, 9, 9, 255));
  let pb = gfx::px_get(&b, 8, 8);
  gfx::free_canvas(&mut a);
  gfx::free_canvas(&mut b);
  let pb_after = gfx::px_get(&b, 8, 8);
  print("free reuse=" + to_string(id_b == id_a) + " stale_read=" + to_string(stale_read) + " b=" + to_string(gfx::red(pb)) + "," + to_string(gfx::green(pb)) + " after=" + to_string(pb_after) + " a=" + to_string(gfx::px_get(&a, 0, 0)));
}
`;

test('a freed canvas gives its surface back and stops drawing', {
  skip: (!ZIG || !SHIM) && 'the llvm backend needs a toolchain and a host shim, and this machine has neither',
}, () => {
  const file = join(dir, 'free.ruu');
  writeFileSync(file, PROGRAM);
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', file, '--backend=llvm',
    '--link=' + SHIM, '--cap=env', '--module-root=compiler/stdruu',
    '--module-root=engine/gpu', '--out=' + dir], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(dir, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The slot came back, so a loop that frees what it creates does not grow.
  assert.match(r.stdout, /reuse=true/, `the freed surface was not handed to the next canvas:\n${r.stdout}`);
  // A freed canvas reads 0 rather than the pixels of whoever owns the slot now.
  assert.match(r.stdout, /stale_read=0/, `a freed canvas read a pixel:\n${r.stdout}`);
  // The live canvas kept its own pixels through four draws aimed at the freed one.
  assert.match(r.stdout, /b=0,255/, `a draw through a freed canvas landed on the surface that reused its id:\n${r.stdout}`);
  // A second free left the surface b owned alone, and a freed canvas reads 0.
  assert.match(r.stdout, /after=0 a=0/, `freeing twice, or reading a freed canvas, went wrong:\n${r.stdout}`);
});

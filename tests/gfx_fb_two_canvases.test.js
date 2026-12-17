// THE SAME PICTURE AS tests/gfx_two_canvases.test.js, ON THE OTHER SEAM. That test draws two
// canvases through engine/gpu/gfx.llvm.ruu, whose canvas carries a surface id from the host seam.
// This one draws the same two rectangles at the same coordinates through examples/gfx/gfx_fb.ruu,
// whose pixel seam is the wasm framebuffer, and asserts the SAME string - so the two read as one
// behaviour proved twice rather than two tests that happen to agree.
//
// WHY IT IS A SECOND TEST AND NOT A SECOND BACKEND OF THE FIRST: the two files are different seams
// over different storage (a host C surface table vs wasm::fb_*), and until the wasm framebuffer
// became a table of surfaces this copy re-made the ONE framebuffer inside new_canvas, so the second
// canvas silently became the first one's storage. That is the defect: not a refusal, a wrong answer.
//
// WHAT THIS CANNOT SEE, said out loud: which surface is PRESENTED to the page, and the trap for
// presenting a freed one. Those are the table's own numbers, read through the module's exports in
// tests/gfx_wasm_surfaces.test.js. This file reads pixels back through the same API a program uses,
// which is what a program can see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const wasm = getBackend('wasm');
const skip = !wasm.available().ok && 'the wasm backend needs a toolchain, and this machine has none';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const dir = mkdtempSync(join(tmpdir(), 'ruu-fb-two-canvas-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The same geometry as tests/gfx_two_canvases.test.js, byte for byte in the four drawing calls.
// a is 64x64 with a red square at 4,4..36,36; b is 32x32 with a green square at 4,4..20,20. a is
// read at 10,10 (inside its red) and at 8,8 (where b's green square is), so a canvas that quietly
// became a view of the other one answers green there instead of red.
const PROGRAM = `import gfx_fb;
fn main() {
  var a = gfx_fb::new_canvas(64, 64);
  gfx_fb::clear(&mut a, gfx_fb::rgb(0, 0, 0));
  gfx_fb::fill_rect(&mut a, 4, 4, 32, 32, gfx_fb::rgb(255, 0, 0));
  var b = gfx_fb::new_canvas(32, 32);
  gfx_fb::clear(&mut b, gfx_fb::rgb(0, 0, 0));
  gfx_fb::fill_rect(&mut b, 4, 4, 16, 16, gfx_fb::rgb(0, 255, 0));
  let pa = gfx_fb::px_get(&a, 10, 10);
  let pb = gfx_fb::px_get(&b, 8, 8);
  let cross = gfx_fb::px_get(&a, 8, 8);
  print("a=" + to_string(gfx_fb::red(pa)) + "," + to_string(gfx_fb::green(pa)) + " b=" + to_string(gfx_fb::red(pb)) + "," + to_string(gfx_fb::green(pb)) + " a-at-b=" + to_string(gfx_fb::green(cross)));
}
`;

test('two canvases each hold their own pixels on the wasm framebuffer', { skip, timeout: 180000 }, () => {
  const file = join(dir, 'two.ruu');
  writeFileSync(file, PROGRAM);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=wasm',
    `--module-root=${join(root, 'examples/gfx')}`, `--out=${dir}`], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(process.execPath, [join(dir, 'program.mjs')], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // The same regex tests/gfx_two_canvases.test.js asserts, on purpose: one behaviour, two seams.
  assert.match(r.stdout, /a=255,0 b=0,255 a-at-b=0/, r.stdout);
});

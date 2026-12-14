import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// THE BEHAVIOUR, NOT THE REFUSAL. Two canvases, one drawn red and one green, each still holding its
// own pixels afterwards. That is what a canvas should do, and it is the assertion that should pass
// unchanged on the day canvases carry handles.
//
// It is marked todo because today it fails at the ASSERTION: engine/gpu has one framebuffer behind
// every canvas, so creating the second one re-initialises it and canvas a's pixel reads back as the
// second canvas's. The day canvases carry handles this goes green with no edit - delete the todo
// marker then, and nothing else.
//
// It was briefly marked todo for a different reason: a commit refused the second new_canvas outright,
// so the program stopped at the creation with a message. That refusal was too broad and is gone - it
// also stopped the four suites that compare two renders sequentially, which is the only way to do
// that in one process on this copy. See the comment on new_canvas in engine/gpu/gfx.llvm.ruu.
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-two-canvas-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROGRAM = `import gfx;
fn main() {
  var a = gfx::new_canvas(64, 64);
  gfx::clear(&mut a, gfx::rgb(0, 0, 0));
  gfx::fill_rect(&mut a, 4, 4, 32, 32, gfx::rgb(255, 0, 0));
  var b = gfx::new_canvas(32, 32);
  gfx::clear(&mut b, gfx::rgb(0, 0, 0));
  gfx::fill_rect(&mut b, 4, 4, 16, 16, gfx::rgb(0, 255, 0));
  let pa = gfx::px_get(&a, 10, 10);
  let pb = gfx::px_get(&b, 8, 8);
  let cross = gfx::px_get(&a, 8, 8);
  print("a=" + to_string(gfx::red(pa)) + "," + to_string(gfx::green(pa)) + " b=" + to_string(gfx::red(pb)) + "," + to_string(gfx::green(pb)) + " a-at-b=" + to_string(gfx::green(cross)));
}
`;

test('two canvases each hold their own pixels', { todo: 'canvases have no handles yet: the second new_canvas re-initialises the one framebuffer' }, (t) => {
  if (!ZIG || !process.env.RUU_SHIM) return t.skip('set RUU_ZIG and RUU_SHIM (fb/shim_env.o)');
  const file = join(dir, 'two.ruu');
  writeFileSync(file, PROGRAM);
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', file, '--backend=llvm',
    '--link=' + process.env.RUU_SHIM, '--cap=env', '--module-root=compiler/stdruu',
    '--module-root=engine/gpu', '--out=' + dir], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(dir, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /a=255,0 b=0,255 a-at-b=0/, r.stdout);
});

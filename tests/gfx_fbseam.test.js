import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { hostShim } from './_shim.js';

// What a Canvas IS on a pixel seam, held in both directions.
//
// docs/GFX.md says, under "One framebuffer, and what a canvas is there": on the framebuffer seams the
// framebuffer is one buffer per process, a second new_canvas at the same size hands back the same
// buffer, a different size frees the first canvas's pixels; and examples/gfx/gfx.ruu, the interpreted
// and js version, is not like that, because its Canvas owns its px vector.
//
// tests/kit/fbseam.ruu prints which of the two it found. The same program is compiled against each
// gfx here, with the module root naming which one is meant, so the seam is the only variable:
//
//   --module-root=examples/gfx   gfx.ruu          each canvas owns its pixels
//   --module-root=engine/gpu     gfx.llvm.ruu     one framebuffer, so two canvases are one memory
//
// The llvm half needs the host framebuffer shim (fb/shim_env.c) and so needs zig; the interpreted half
// always runs. If the seam ever grows a buffer per canvas, the llvm half fails on
// "fbseam same-size separate" and the paragraph above is what has to change with it.
const tc = getBackend('llvm').available();
const shim = tc.ok ? hostShim() : null;
const skip = tc.ok
  ? (shim ? false : 'zig is not on this runner, so the host framebuffer shim cannot be built')
  : `zig unavailable: ${tc.reason}`;
const dir = mkdtempSync(join(tmpdir(), 'ruu-fbseam-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const FILE = 'tests/kit/fbseam.ruu';

const OWN = ['fbseam same-size separate', 'fbseam control untouched', 'fbseam resize kept'];
const SEAM = ['fbseam same-size aliased', 'fbseam control untouched', 'fbseam resize released reads-newer'];

test('the interpreted gfx: each canvas owns its pixels', () => {
  const r = run([RUU, 'run', FILE, '--module-root=examples/gfx']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), OWN);
});

test('the llvm seam: one framebuffer, so two live canvases are one memory', { skip }, () => {
  const out = join(dir, 'fbseam');
  const b = run([RUU, 'build', FILE, '--backend=llvm', '--module-root=engine/gpu', `--link=${shim}`, `--out=${out}`]);
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), SEAM);
});

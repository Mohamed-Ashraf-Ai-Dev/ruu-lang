// Four textures live at once, drawn from in one frame.
//
// The runtime used to offer one staging/atlas slot (gpu::tex_upload): a program with a glyph atlas
// and a font atlas in the same frame had them overwrite each other, and the second one to upload
// won. Two textures is where a single slot still looks like it works, so this holds the named-image
// path (gpu::img_upload, one id per upload, gpu::tex_bind by id) to four: four uploads, four quads
// in one batch, four readbacks, each showing its own colour and not another texture's.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const zig = llvmInternals.findZig();
const shim = hostShim();
const opts = { skip: (!zig && 'Zig unavailable') || (!shim && 'no zig to build fb/shim_env.c') };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-tex4-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// ONE MODULE ROOT, AND IT IS engine/gpu. This test used to pass examples/gfx as a second root
// because that is where a gfx module lived; the seam split gave engine/gpu its own neutral
// engine/gpu/gfx.ruu, so passing both makes the name 'gfx' resolve twice and the build refuses with
// E0402 before anything runs. examples/gfx/gfx.ruu is an older 1,076-line fork of the rasterizer that
// the examples in that directory still build against by entry directory; it is not needed here.
test('four textures are live at once and each draws its own pixels', opts, () => {
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', join(root, 'examples/gpu/tex4_check.ruu'), '--backend=llvm', `--link=${shim}`, `--module-root=${join(root, 'engine/gpu')}`, `--out=${join(dir, 'tex4')}`], {
    env: { ...process.env, RUU_ZIG: zig },
    encoding: 'utf8',
  });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const run = spawnSync(join(dir, 'tex4', 'program'), [], { env: { ...process.env, SHIM_W: '400', SHIM_H: '120' }, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout;
  // four different ids: a shared slot hands back one
  assert.match(out, /distinct=1/, out);
  assert.match(out, /draw_calls=4 quads=4/, out);
  for (let i = 1; i <= 4; i += 1) assert.match(out, new RegExp(`tex${i} at \\d+,\\d+ got=(\\d+) want=\\1 OK`), out);
  assert.match(out, /tex4_check PASS/, out);
});

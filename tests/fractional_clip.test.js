import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// A CLIP EDGE INSIDE A PIXEL CARRIES COVERAGE. Until now set_clip took integers and the scanline fill
// clamped to those integer bounds, so an anti-aliased shape cut by a clip lost its coverage at the
// boundary: background at x=239, full fill at x=240, nothing in between. The same hard cut showed in
// the reference scene's tile 4.
//
// tests/fractional_clip/main.ruu sets the clip at x=24.5 and y=8.25, draws an opaque disc over it,
// and compares the boundary pixels against gfx::blend's own answer for the same colour and coverage -
// half at the left edge, three quarters at the top edge - rather than against a literal that could
// drift from the renderer.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-frac-clip-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the fractional-clip comparison has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the fractional-clip comparison cannot run, and a check that cannot run must not report as passed');
});

test('a clip edge inside a pixel carries the fraction of that pixel it leaves', () => {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, 'fc');
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/fractional_clip/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', '--module-root=engine/gpu', `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^CLIP-OK$/m, r.stdout);
  assert.match(r.stdout, /^left 23=0 24=\d+ 25=255$/m, r.stdout);
  assert.match(r.stdout, /^top {2}7=0 8=\d+ 9=255$/m, r.stdout);
});

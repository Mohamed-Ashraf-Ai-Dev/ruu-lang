// The demo scene is a grid: every element sits in a cell of a laid-out box and carries a label on
// that cell's own label row. The property that failed on the device was a label pinned to the
// bottom edge of the frame, 400px below the shape it named, so it is checked here instead: every
// label must fit its cell horizontally, sit on the label row, and stay clear of the element rect
// above it. The program checks it on every run (and in RUU_SCENE_CHECK=1, which stops before any
// GPU work), so this test needs no surface and no screenshot.
import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => {
  try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; }
};
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const shim = hostShim();

test('every label in the gpu scene demo fits its own cell and clears its element', {
  skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false,
  timeout: 120000,
}, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-scene-'));
  const b = spawnSync(process.execPath, [cli, 'build', join(root, 'engine/gpu/android/gpu_main.ruu'), '--backend=llvm', `--link=${shim}`, '--cap=env', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, RUU_SCENE_CHECK: '1', GFX_DIR: out } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const labels = r.stdout.split('\n').filter((l) => l.startsWith('scene-label '));
  // The grid is scaled from the surface, so both sizes must lay out: the 360x800 host surface the
  // 1:1 frame is taken on, and the emulator's 1080x2400.
  assert.equal(labels.length, 18, 'one check per labelled element per surface:\n' + r.stdout);
  for (const size of ['360x800', '1080x2400']) {
    assert.equal(labels.filter((l) => l.startsWith('scene-label ' + size + ' ')).length, 9, size + '\n' + r.stdout);
  }
  assert.ok(labels.every((l) => l.endsWith(' ok')), 'every label must fit its cell and clear its element:\n' + r.stdout);
  assert.match(r.stdout, /^scene-check bad=0$/m, r.stdout);
});

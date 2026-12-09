import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// A fill must paint the same pixels wherever the shape sits. The bug this pins: a refactor gave the
// span emitter the parameter order (x0, x1, y) while every call site passed (x0, y, x1), so a span
// that belonged on one row was painted on the row named by its own x coordinate. The triangle in
// filltest.ruu is filled at its own position and again 23 px right, 25 px down and both ways; every
// rendering must match the first pixel for pixel.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const app = join(root, 'examples', 'kit-demo', 'filltest.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-fill-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a fill paints the same pixels wherever the shape sits', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shim}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: process.env, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^FILL-INVARIANT-OK diffs=0 y=0 x=0$/m, r.stdout);
});

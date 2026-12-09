import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// The span replay must draw the same pixels as the per-pixel replay it replaced.
//
// mask_replay used to call gfx::plot once per ink pixel; it now calls gfx::blend_span once per run
// of equal coverage, with the colour carrying alpha (alpha * coverage + 127) / 255 so the span
// arithmetic is the same one plot did. That equivalence is arithmetic, not a feeling: this fixture
// replays every baked mask both ways into the same framebuffer and counts differing pixels, so any
// drift in the run scan, the alpha conversion, the origin or the clip handling fails here.
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const app = join(root, 'tests', 'fixtures', 'maskreplay.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-maskreplay-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const field = (line, name) => {
  const m = new RegExp(`${name}=(-?\\d+)`).exec(line);
  return m ? Number(m[1]) : null;
};

test('the span replay draws the same pixels as the per-pixel replay', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app,
    '--backend=llvm', `--link=${shim}`, '--android-gfx', '--cap=env',
    `--module-root=${join(root, 'compiler', 'stdruu')}`,
    `--module-root=${join(root, 'engine', 'gpu')}`,
    `--module-root=${join(root, 'examples', 'kit-demo-ar')}`,
    `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, SHIM_W: '1080', SHIM_H: '2400' }, timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const line = r.stdout.split('\n').find((l) => l.startsWith('MASKREPLAY masks='));
  assert.ok(line, `the fixture did not report:\n${r.stdout}`);

  const masks = field(line, 'masks');
  assert.ok(masks >= 20, `expected the two lines to bake a set of masks, got ${masks}:\n${line}`);
  const ink = field(line, 'ink');
  assert.ok(ink > 1000, `the comparison is vacuous, only ${ink} non-cleared pixels were seen:\n${line}`);
  const diffs = field(line, 'diffs');
  assert.equal(diffs, 0, `the span replay differs from the per-pixel replay in ${diffs} pixels (first mask ${field(line, 'first_bad')}):\n${line}`);
});

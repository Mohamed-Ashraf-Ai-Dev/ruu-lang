import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// AN INTEGER SCALE MAPS EVERY SOURCE ROW ONTO A BLOCK OF EXACTLY 4 DESTINATION ROWS - ASSERTED OVER ALL
// 80 ROWS OF THE BLOCK, NOT AT THE TWO LINES INSIDE IT.
//
// The sentence this replaces said "exactly 2 values, the horizontal line occupying rows 432-435 and the
// vertical one columns 1070-1073, four rows and four columns with nothing doubled and nothing
// half-covered". Every number in it is true, and none of them can fail on the thing it names: a source
// row doubled outside those two bands leaves all of it true. So the probe reports the whole mapping
// instead - 3 bands covering rows 0..31, 32..35 and 36..79 with runs 32, 4 and 44, 944 ink pixels, 0
// pixels that are neither ink nor background, 0 pixels differing from the reference computed
// independently, and 2 row-edge changes.
//
// PROVED BY BREAKING IT. Mutating blit_scaled's row rule from (j*sh)/dh to nearest-centre sampling,
// (j*sh + dh/2)/dh, gives 4 bands (30, 4, 44, 2), 2 of 3 runs divisible by 4, 3 edges, the line moved to
// rows 30..33 and 632 pixels off the reference. The old sentence survived that mutation; these
// assertions do not.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-scale4x-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the 4x scale probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the 4x scale probe cannot run, and a check that cannot run must not report as passed');
});

test('a 4x blit gives every source row exactly 4 destination rows, measured over all 80', () => {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, 's4');
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/scale4x/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', '--module-root=engine/gpu', `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const lines = r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  const block = lines.find((l) => l.startsWith('block '));
  assert.ok(block, 'the probe reported the block: ' + r.stdout);
  assert.match(block, /ink=944 /, 'the block carries 944 ink pixels: ' + block);
  assert.match(block, / other=0 /, 'no pixel is a blend of ink and background: ' + block);
  assert.match(block, /expect_diff=0$/, 'every pixel agrees with the mapping computed independently: ' + block);

  const bands = lines.filter((l) => l.startsWith('band '));
  assert.deepEqual(bands, [
    'band ink=4 left=80 right=83 rows=0..31 run=32 srcrows=8',
    'band ink=160 left=0 right=159 rows=32..35 run=4 srcrows=1',
    'band ink=4 left=80 right=83 rows=36..79 run=44 srcrows=11',
  ], 'the whole block is three bands, in this order, with these runs: ' + r.stdout);

  const summary = lines.find((l) => l.startsWith('bands='));
  assert.equal(summary, 'bands=3 runs_divisible_by_4=3',
    'every band is a whole number of destination rows per source row: ' + summary);

  const edges = lines.find((l) => l.startsWith('edges='));
  assert.equal(edges, 'edges=2', 'ink changes on exactly two rows, entering the line and leaving it: ' + edges);
});

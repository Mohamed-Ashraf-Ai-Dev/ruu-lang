import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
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
// row doubled outside those two bands leaves all of it true.
//
// So the probe reports the whole mapping - 3 bands covering rows 0..31, 32..35 and 36..79 with runs 32,
// 4 and 44, 944 ink pixels, 0 pixels that are neither ink nor background, 0 pixels differing from the
// reference computed independently, and 2 row-edge changes - and `validate` below is the single place
// those numbers are checked.
//
// THE MUTATION IS PART OF THE TEST, not only of the commit message, because it is the only evidence that
// `validate` bites. The second test copies engine/gpu into a temp directory, changes blit_scaled's row
// rule from (j*sh)/dh to nearest-centre sampling (j*sh + dh/2)/dh in the copy, builds the same probe
// against that module root, and requires `validate` to REJECT the result. If someone later loosens the
// assertions to something the drift also satisfies, that test goes red.
const ZIG = process.env.RUU_ZIG;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-scale4x-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function buildAndRun(moduleRoot, name) {
  const shim = join(dir, 'shim_env.o');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', shim], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [ruu, 'build', join(root, 'tests/scale4x/main.ruu'),
    '--backend=llvm', `--link=${shim}`, '--cap=env', `--module-root=${moduleRoot}`, `--out=${out}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}

// The rule, in one place: a 4x blit of a 40x20 source into 160x80 is three bands, the middle one is
// the single source row that carries the horizontal line, every run is a whole number of destination
// rows per source row, and exactly two rows change their ink count.
function validate(lines) {
  const block = lines.find((l) => l.startsWith('block '));
  assert.ok(block, 'the probe reported the block: ' + lines.join(' | '));
  assert.match(block, /ink=944 /, 'the block carries 944 ink pixels: ' + block);
  assert.match(block, / other=0 /, 'no pixel is a blend of ink and background: ' + block);
  assert.match(block, /expect_diff=0$/, 'every pixel agrees with the mapping computed independently: ' + block);

  const bands = lines.filter((l) => l.startsWith('band '));
  assert.deepEqual(bands, [
    'band ink=4 left=80 right=83 rows=0..31 run=32 srcrows=8',
    'band ink=160 left=0 right=159 rows=32..35 run=4 srcrows=1',
    'band ink=4 left=80 right=83 rows=36..79 run=44 srcrows=11',
  ], 'the whole block is three bands, in this order, with these runs: ' + lines.join(' | '));

  assert.equal(lines.find((l) => l.startsWith('bands=')), 'bands=3 runs_divisible_by_4=3',
    'every band is a whole number of destination rows per source row');
  assert.equal(lines.find((l) => l.startsWith('edges=')), 'edges=2',
    'ink changes on exactly two rows, entering the horizontal line and leaving it');
}

test('the 4x scale probe has what it needs to run', () => {
  assert.ok(ZIG, 'set RUU_ZIG: without a zig binary the 4x scale probe cannot run, and a check that cannot run must not report as passed');
});

test('a 4x blit gives every source row exactly 4 destination rows, measured over all 80', () => {
  validate(buildAndRun(join(root, 'engine/gpu'), 's4'));
});

test('the mutation the assertions must catch: nearest-centre sampling is rejected by the same rule', () => {
  const mod = join(dir, 'gpu-mutated');
  const cp = spawnSync('cp', ['-r', join(root, 'engine/gpu'), mod], { encoding: 'utf8' });
  assert.equal(cp.status, 0, cp.stderr);
  const gfx = join(mod, 'gfx.llvm.ruu');
  const src = readFileSync(gfx, 'utf8');
  const from = '    let syy = sy + (j * sh) / dh;';
  assert.equal(src.split(from).length - 1, 1, 'the row rule is still the one this mutation targets');
  writeFileSync(gfx, src.replace(from, '    let syy = sy + (j * sh + dh / 2) / dh;'));

  const mutated = buildAndRun(mod, 's4m');
  assert.match(mutated.find((l) => l.startsWith('block ')), /expect_diff=632$/,
    'the mutation moves 632 pixels off the reference: ' + mutated.join(' | '));
  assert.throws(() => validate(mutated), /944 ink pixels|three bands|divisible|two rows/,
    'the drift must be rejected by the same rule that accepts the real tree: ' + mutated.join(' | '));
});

// THE TIMELINE'S ALLOCATION CLAIM HAS TO BE ASSERTED BY SOMETHING, or "a frame allocates nothing" is a
// number in a commit message. tests/leak-anim-frame holds two fixtures that are the same program at two
// frame counts; this file is what makes a per-frame allocation red instead of a line someone has to
// remember to check.
//
// WHY TWO COUNTS AND NOT TWO RUNS. The same binary shape advanced 2,000 times and 4,000 times makes the
// per-frame figure a difference between two iteration counts. Two runs of one file would make it a
// run-to-run comparison, where allocator noise and a warm cache are indistinguishable from a change.
//
// THE ANSWER IS ASSERTED TOO, and it is what makes the allocation number mean anything: the accumulator
// is 53519360 at 2,000 frames and 107038720 at 4,000, exactly double. A sampler that stopped early, or
// one the compiler optimised out of the loop, prints a flat line and measures nothing - the trap that
// made another lane's first cost reading look like zero. Each run's EXIT STATUS is asserted before any
// number is read, for the same reason.
//
// WHAT A GREEN HERE DOES NOT SAY: not that BUILDING a timeline is allocation-free (key() inserts into
// the middle of a Vec and track() pushes, both allocate, both are setup), not that drawing what a
// timeline animates is free, and not that the counter sees anything but libc allocations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { hostShim } from './_shim.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-anim-frame');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-animframe-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function counter() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, so, shim) {
  const d = tempDir();
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`),
    '--backend=llvm', `--link=${shim}`, '--cap=env',
    '--module-root=engine/gpu', '--module-root=compiler/stdruu', '--module-root=examples/kit-demo', `--out=${out}`],
  { encoding: 'utf8', cwd: root });
  assert.equal(b.status, 0, `${name}: build failed:\n${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: root, env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line in stderr: ${r.stderr}`);
  const a = /answer=(\d+)/.exec(r.stdout);
  assert.ok(a, `${name}: no answer line in stdout: ${r.stdout}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), answer: Number(a[1]) };
}

test('a timeline frame allocates nothing, at two frame counts', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the timeline frame allocation and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const shim = hostShim();
  assert.ok(shim, 'the host shim is missing (tests/_shim.js): the fixtures call ruu_gfx_blit_rect and ruu_gfx_swap');
  const so = counter();

  const short = run('anim_frame_2000', so, shim);
  const long = run('anim_frame_4000', so, shim);

  // THE MOTION RAN, and ran twice as long: an early exit or an optimised-out loop cannot print this.
  assert.equal(short.answer, 53519360, `2,000 frames printed ${short.answer}: the sampler did not run the motion`);
  assert.equal(long.answer, 107038720, `4,000 frames printed ${long.answer}: the sampler did not run the motion`);
  assert.equal(long.answer, short.answer * 2, 'the answer is not exactly double, so the two runs are not the same motion at two lengths');

  // AND IT ALLOCATED NOTHING PER FRAME. A single block a frame would be 2,000 blocks across the two
  // counts; the two totals are compared rather than the per-frame figure, so a fractional drift cannot
  // hide under a rounding step.
  assert.equal(long.blocks, short.blocks,
    `blocks alive at exit moved from ${short.blocks} at 2,000 frames to ${long.blocks} at 4,000: a frame retains a block`);
  assert.equal(long.bytes, short.bytes,
    `bytes alive at exit moved from ${short.bytes} at 2,000 frames to ${long.bytes} at 4,000: a frame retains memory`);
});

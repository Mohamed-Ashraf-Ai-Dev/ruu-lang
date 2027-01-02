// Binding a Vec element to a local allocates nothing: `let p = v[i]` costs the same blocks as
// reading `v[i].a` in place, and neither grows with the loop count.
//
// The two programs are instruments written by the physics lane (2026-12-08, a3e278b) while it was
// measuring what a per-element copy costs a solver step. On that commit they were red by exactly
// one block per binding - 100,210 live blocks and 807,900 B at 100,000 bindings against 210 blocks
// for the in-place read - and the ownership work since then took them to a flat 8. Neither program
// had a test on it, so nothing would have noticed the leak coming back. This is that test: the
// counter is tools/leak/mtrack_live.c, the control is the same binary's in-place read, and the
// assertion is zero, not "less than before".
//
// The leak these two were written for is already fixed, and this guard is what keeps it fixed. A
// green run here is not evidence that there was never a defect: at a3e278b the same two programs
// leak one block per binding, and the assertion below is written so that it says so.
//
// The two shapes are kept apart on purpose. alloc_bindleak is one 8-byte field and says the block
// itself is not allocated; alloc_fieldcopy is a 64-byte eight-field struct and says the block is
// not allocated and not sized to the element either, which is the copy a solver actually makes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vec-binding-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const have = (cmd) => { try { spawnSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { spawnSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A skipped test exits 0, and a green suite with this guard absent is the failure it exists to
// prevent, so a missing toolchain is a failure here and the message says what it is for.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only guard that binding a Vec element allocates nothing, and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test is the only guard that binding a Vec element allocates nothing, and must not be skipped silently');
}

function counter() {
  const so = join(tempDir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(fixture) {
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/game', fixture), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${fixture}: ${b.stdout}${b.stderr}`);
  return join(out, 'program');
}

// One run. A non-zero exit is a crash in the program, not a slow run, and it is reported as such.
function run(program, args, so) {
  const r = spawnSync(program, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so }, timeout: 300000 });
  assert.equal(r.status, 0, `${program} ${args.join(' ')} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${program} ${args.join(' ')}: no counter line: ${r.stderr}`);
  const sum = /sum ([0-9.]+)/.exec(r.stdout);
  assert.ok(sum, `${program} ${args.join(' ')}: no sum line, so the loop did not run: ${r.stdout}`);
  assert.ok(Number(sum[1]) > 0, `${program} ${args.join(' ')}: the loop ran but summed nothing: ${r.stdout}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

// The claim is per iteration: two counts, the difference divided by the difference in iterations.
// An absolute count alone cannot tell an improvement from a regression, and a startup constant
// would hide inside it.
//
// The two programs do not take their arguments in the same order - alloc_bindleak is <n> <mode> and
// alloc_fieldcopy is <mode> <n> - so each caller passes its own argv rather than a number this
// helper drops into a fixed slot. Getting that wrong is invisible: a wrong order makes both runs
// execute the same default path, the difference is zero, and the assertion passes without ever
// having varied anything. That is why the red proof below runs this file itself at a3e278b instead
// of trusting counts measured by hand.
function perIteration(program, smallArgv, largeArgv, so) {
  const a = run(program, smallArgv, so), b = run(program, largeArgv, so);
  const small = Number(smallArgv.find((x) => /^\d+$/.test(x)));
  const large = Number(largeArgv.find((x) => /^\d+$/.test(x)));
  return { a, b, blocks: (b.blocks - a.blocks) / (large - small), bytes: (b.bytes - a.bytes) / (large - small) };
}

test('binding a Vec element allocates nothing, and the in-place read is the control', { timeout: 900000 }, () => {
  requireToolchain();
  const so = counter();
  const program = build('alloc_bindleak.ruu');

  const bind = perIteration(program, ['10000', 'bind'], ['1000000', 'bind'], so);
  const read = perIteration(program, ['10000', 'read'], ['1000000', 'read'], so);
  assert.equal(bind.blocks.toFixed(2), '0.00', `bind: blocks per binding ${bind.blocks} (${bind.a.blocks} -> ${bind.b.blocks} over 10k -> 1M)`);
  assert.equal(bind.bytes.toFixed(2), '0.00', `bind: bytes per binding ${bind.bytes} (${bind.a.bytes} -> ${bind.b.bytes})`);
  assert.equal(read.blocks.toFixed(2), '0.00', `read (control): blocks per read ${read.blocks}`);
  assert.equal(read.bytes.toFixed(2), '0.00', `read (control): bytes per read ${read.bytes}`);
  // Stronger than the delta and the reason the two runs are on one binary: a binding must cost the
  // same blocks as reading the field in place. Equality here is what makes the control a control.
  assert.equal(bind.b.blocks, read.b.blocks, `binding a one-field element allocated ${bind.b.blocks - read.b.blocks} blocks more than reading it in place at 1M`);
  assert.equal(bind.b.bytes, read.b.bytes, `binding a one-field element held ${bind.b.bytes - read.b.bytes} bytes more than reading it in place at 1M`);
});

test('binding an eight-field element allocates nothing either, so the copy is not sized to the element', { timeout: 900000 }, () => {
  requireToolchain();
  const so = counter();
  const program = build('alloc_fieldcopy.ruu');

  // 200 elements a pass, so 200 passes is 40,000 bindings and 400 is 80,000.
  const bind = perIteration(program, ['let-big', '200'], ['let-big', '400'], so);
  const read = perIteration(program, ['read-big', '200'], ['read-big', '400'], so);
  assert.equal(bind.blocks.toFixed(2), '0.00', `let-big: blocks per pass ${bind.blocks} over 200 elements a pass (${bind.a.blocks} -> ${bind.b.blocks} over 200 -> 400 passes, 40k -> 80k bindings)`);
  assert.equal(bind.bytes.toFixed(2), '0.00', `let-big: bytes per pass ${bind.bytes} (${bind.a.bytes} -> ${bind.b.bytes}; 12,800 B a pass if the 64 B block came back)`);
  assert.equal(read.blocks.toFixed(2), '0.00', `read-big (control): blocks per read ${read.blocks}`);
  assert.equal(bind.b.blocks, read.b.blocks, `binding an eight-field element allocated ${bind.b.blocks - read.b.blocks} blocks more than reading it in place at 400 passes`);
});

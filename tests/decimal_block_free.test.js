// A DECIMAL VALUE IS A BLOCK, AND A NATIVE THAT BUILDS ONE HANDS IT TO THE CALLER.
//
// llvm.js's representation note says decimals are pointers to heap blocks - { i128 unscaled, i64
// scale, i64 money }, 32 bytes - but `decimal` is a PRIM (compiler/types/types.js), so the block-end
// free branches, which ask "string or bytes?" and "is this an aggregate?", both missed it. A local
// bound to a native that builds a decimal kept its block: 3.00 blocks / 96.00 B an iteration,
// measured at 221fe27f with the live counter at n=2,000.
//
// THE RULE: a decimal local whose initialiser is a CALL to a native on a short whitelist is freed at
// the block's end, under the same reads-only proof the string branch uses - which also had to learn
// that the natives returning a NUMBER from a decimal (decimal_scale, sign_decimal, the two
// predicates) cannot carry the block out. Without that half the rule only fired for a local nothing
// read, which is dead code, not a program.
//
// ONE FIXTURE PER WHITELIST ENTRY, AND ONE PER NAME THAT CAME OFF IT. A whitelist written from what
// the natives are FOR rather than from what their C bodies DO is a list of assumptions: three of the
// seven entries returned one of their ARGUMENTS, and `let d = math::min_decimal(a, b)` aborted with
// "free(): double free detected in tcache 2" at n=200 while the same program on main read clean.
// Every entry is now a fixture, and every fixture asserts three things: the printed answer, the
// blocks that stayed live a call, and the allocations a call. The allocation count is what tells a
// block that was freed from a block that was never built.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/decimal_free');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-dec-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const run = (name, n, so) => {
  const d = dir();
  const raw = readFileSync(join(FIX, `${name}.ruu`), 'utf8');
  writeFileSync(join(d, 'main.ruu'), raw.replace('i < 2000', `i < ${n}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+) load=[0-9.]+ lost_insert=\d+ lost_chain=\d+ allocs=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), allocs: Number(m[3]) };
};

// decimal_scale of the value each fixture builds, computed here in JS so the answer is checked
// against a source of truth the compiler cannot mutate.
//   1.5 * 2.5 = 3.75 -> 2      1.5 -> 1          1.5 + 2.25 = 3.75 -> 2
//   1.5 - 2.25 = -0.75 -> 2    |2.5 - 1.0| = 1.5 -> 1   min(1.5, 2.25) = 1.5 -> 1
//   max(1.5, 2.25) = 2.25 -> 2  abs(1.5) = 1.5 -> 1     abs(1.0 - 2.5) = 1.5 -> 1
const EXPECT = {
  from_native: 2, literal_ctl: 1,
  add_let: 2, sub_let: 2,
  abs_diff_pos: 1, abs_diff_neg: 1,
  min_let: 1, max_let: 2,
  abs_pos: 1, abs_neg: 1,
};
// Blocks that stay live a call, and allocations a call.
//   from_native 2 blocks: the two operand literals, which the rule must not free - they are the
//               argument-temporary row. 3 allocations: two literals and the product.
//   literal_ctl 1 block: its literal, one per evaluation.
//   the four whitelist natives: the block the let owns is freed, so 0 blocks and 1 allocation.
//   abs_diff_neg 1 block, 2 allocations: the intermediate the native leaves when it negates.
//   min/max/abs_pos 0 and 0: they return an argument and build nothing.
//   abs_neg 1 block, 1 allocation: the block abs builds when it negates, which no free releases now
//               that abs is off the whitelist. Its row, not a limit.
// TWO ENTRIES MOVED WHEN A DECIMAL LITERAL BECAME ONE MODULE CONSTANT (see
// tests/decimal_literal_hoist.test.js): from_native 2.00 -> 0.00 and literal_ctl 1.00 -> 0.00. The
// blocks they kept were the literal operands 1.5d and 2.5d, one per evaluation, and the control's
// literal. The rule is unchanged and still frees the block the native built - the allocation counts
// below are what says so, and they did not move. Measured at n=2,000: from_native 4,001 -> 1 block,
// literal_ctl 2,001 -> 1, answers unchanged at 4,000 and 2,000.
const BLOCKS = {
  from_native: 0, literal_ctl: 0,
  add_let: 0, sub_let: 0,
  abs_diff_pos: 0, abs_diff_neg: 1,
  min_let: 0, max_let: 0,
  abs_pos: 0, abs_neg: 1,
};
// AND THE ALLOCATIONS MOVED WITH THEM, which is the same fact from the other side: from_native
// 3.00 -> 1.00 a call (the product, no longer the two literals) and literal_ctl 1.00 -> 0.00. The
// product is still built and still freed; what stopped being built is the literal.
const ALLOCS = {
  from_native: 1, literal_ctl: 0,
  add_let: 1, sub_let: 1,
  abs_diff_pos: 1, abs_diff_neg: 2,
  min_let: 0, max_let: 0,
  abs_pos: 0, abs_neg: 1,
};

test('a decimal built by a native is freed at the block end; one that returns an argument is not', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of Object.keys(EXPECT)) {
    const a = run(name, 2000, so);
    const b = run(name, 4000, so);
    assert.equal(a.out, String(EXPECT[name] * 2000), `${name} at n=2000: printed ${a.out}, expected ${EXPECT[name] * 2000}`);
    assert.equal(b.out, String(EXPECT[name] * 4000), `${name} at n=4000: printed ${b.out}, expected ${EXPECT[name] * 4000}`);
    const perCall = (b.blocks - a.blocks) / 2000;
    const allocsPerCall = (b.allocs - a.allocs) / 2000;
    assert.equal(perCall.toFixed(2), BLOCKS[name].toFixed(2), `${name}: ${perCall} blocks a call stayed live, expected ${BLOCKS[name]}`);
    assert.equal(allocsPerCall.toFixed(2), ALLOCS[name].toFixed(2), `${name}: ${allocsPerCall} allocations a call, expected ${ALLOCS[name]}`);
  }
});

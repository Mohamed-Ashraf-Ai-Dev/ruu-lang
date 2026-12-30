// A DECIMAL VALUE IS A BLOCK, AND ONE BUILT BY A NATIVE IS THE BLOCK'S OWNER'S TO FREE.
//
// llvm.js's representation note says decimals are pointers to heap blocks - { i128 unscaled, i64
// scale, i64 money }, 32 bytes - but `decimal` is a PRIM (compiler/types/types.js), so the block-end
// free branches, which ask "string or bytes?" and "is this an aggregate?", both missed it. A local
// bound to a native that builds a decimal kept its block: 3.00 blocks / 96.00 B an iteration,
// measured at 221fe27f with the live counter at n=2,000.
//
// THE RULE: a decimal local whose initialiser is a CALL to a native on a short whitelist (the ones
// whose implementation allocates and returns the block) is freed at the block's end, under the same
// reads-only proof the string branch uses - which also had to learn that the natives returning a
// NUMBER from a decimal (decimal_scale, sign_decimal, the two predicates) cannot carry the block out.
// Without that half the rule only fired for a local nothing read, which is dead code, not a program.
//
// THE NUMBER LANDS AT 2, NOT 0, AND THAT IS THE POINT: the two blocks that remain are the operand
// temporaries the call materialises (the natives take pointers), which is the argument-temporary
// family and not this rule. The literal control is the other direction: a decimal literal allocates
// nothing itself, so the rule must never free it - it reads 1 block a pass, the operand temporary,
// before and after.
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
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]) };
};

// decimal_scale(1.5 * 2.5) = decimal_scale(3.75) = 2; decimal_scale(1.5) = 1. Both are computed here,
// in JS, so the answer assertion is against a source of truth the compiler cannot mutate.
const EXPECT = { from_native: 2, literal_ctl: 1 };
// Blocks a call that must stay live: the two operand temporaries for the native call, and the one
// operand temporary for the literal. A decimal LITERAL allocates nothing on its own, so the rule must
// not fire for it - that is what the second number guards.
const BLOCKS = { from_native: 2, literal_ctl: 1 };

test('a decimal built by a native is freed at the block end; a literal is not', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of ['from_native', 'literal_ctl']) {
    const a = run(name, 2000, so);
    const b = run(name, 4000, so);
    assert.equal(a.out, String(EXPECT[name] * 2000), `${name} at n=2000: printed ${a.out}, expected ${EXPECT[name] * 2000}`);
    assert.equal(b.out, String(EXPECT[name] * 4000), `${name} at n=4000: printed ${b.out}, expected ${EXPECT[name] * 4000}`);
    const perCall = (b.blocks - a.blocks) / 2000;
    assert.equal(perCall.toFixed(2), BLOCKS[name].toFixed(2),
      `${name}: ${perCall} blocks a call stayed live, expected ${BLOCKS[name]} (before this rule from_native read 3.00)`);
  }
});

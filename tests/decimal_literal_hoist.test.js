// A DECIMAL LITERAL IS ONE BLOCK FOR THE PROGRAM, NOT ONE PER EVALUATION.
//
// A decimal value is a pointer to a 32-byte block, so every evaluation of a literal allocated a
// block, and nothing freed it: the same literal twice in one expression read 3.00 blocks / 96.00 B
// a call against 2.00 for the same expression bound to a let. The block is a constant - the runtime
// reads every decimal it is handed and builds a new one - so DecimalLit emits it once as a private
// constant ({ i128 unscaled, i64 scale, i64 flags }) and the evaluation is a pointer to that.
//
// THE ASSERTIONS ARE ALLOCATIONS, NOT ONLY BLOCKS. A live-block count cannot tell "allocated and
// freed" from "never allocated", and never allocating is the whole claim: the alloc count is the
// counter's own figure for how many times the program asked for memory, so the literal shapes must
// read 0.00 allocations a call and the shapes that call a native must read exactly 1.00 - the
// result the native built.
//
// THE TRAP THIS FILE EXISTS FOR is the let: the decimal free rule frees a let's block at the end of
// its scope, so a hoisted literal bound to a let must never reach that free. let_call is that shape
// and runs under MALLOC_CHECK_=3, because the failure mode is a second free of memory that is not in
// the heap and a block count would not show it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/decimal_literal_hoist');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-declit-')); dirs.push(d); return d; };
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
  assert.equal(r.status, 0, `${name}: exited ${r.status} - a second free of a hoisted literal reads like this: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+) load=[0-9.]+ lost_insert=\d+ lost_chain=\d+ allocs=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), allocs: Number(m[3]) };
};

// decimal_scale(1.5 * 1.5) = decimal_scale(2.25) = 2; decimal_scale(1.5) = 1;
// decimal_scale(1.5 * 2.5) = decimal_scale(3.75) = 2. Computed here, in JS, against a source of
// truth the compiler cannot mutate.
const SCALE = { arg_twice: 2, let_alone: 1, let_call: 2, computed_arg: 2, vec_clear: 1, vec_native: 2 };
// Blocks that must stay live per call, and allocations per call. Before the hoist the same four read
// 3.00 / 1.00 / 2.00 / 1.00 blocks: the literal shapes moved, the computed shape did not.
// A COMPUTED DECIMAL IN ARGUMENT POSITION IS FREED once the native has read it (1 Jan), so arg_twice
// and computed_arg read 0.00 blocks a call where they read 1.00 before: the block the expression
// built for that position had no other owner, and the row that used to count it as a leak was
// counting a block nothing could reach.
const BLOCKS = { arg_twice: 0, let_alone: 0, let_call: 0, computed_arg: 0, vec_clear: 0, vec_native: 1 };
const ALLOCS = { arg_twice: 1, let_alone: 0, let_call: 1, computed_arg: 1, vec_clear: 2, vec_native: 3 };

test('a decimal literal is one block for the program, and a call in argument position is freed', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of ['arg_twice', 'let_alone', 'let_call', 'computed_arg', 'vec_clear', 'vec_native']) {
    const a = run(name, 2000, so);
    const b = run(name, 4000, so);
    assert.equal(a.out, String(SCALE[name] * 2000), `${name} at n=2000: printed ${a.out}, expected ${SCALE[name] * 2000}`);
    assert.equal(b.out, String(SCALE[name] * 4000), `${name} at n=4000: printed ${b.out}, expected ${SCALE[name] * 4000}`);
    const perCall = (b.blocks - a.blocks) / 2000;
    const allocsPerCall = (b.allocs - a.allocs) / 2000;
    assert.equal(perCall.toFixed(2), BLOCKS[name].toFixed(2),
      `${name}: ${perCall} blocks a call stayed live, expected ${BLOCKS[name]} (before the hoist arg_twice read 3.00, let_alone 1.00, let_call 2.00, computed_arg 1.00)`);
    assert.equal(allocsPerCall.toFixed(2), ALLOCS[name].toFixed(2),
      `${name}: ${allocsPerCall} allocations a call, expected ${ALLOCS[name]} - a literal must allocate nothing at all`);
  }
});

// THE CONTROL FOR THE IMMORTAL BIT. The bit is the only thing between a free site that names a hoisted
// literal and the program's own constant data, so it has to be shown firing rather than asserted: this
// builds two copies of the compiler with the decimal free widened to accept ANY decimal-init let - a
// site this tree does not have - and removes the decBlock branch from the second. The fixture's let
// keeps a slot because its init is an `if`: `let d = 1.5d` is folded to the constant and has no slot,
// which is why the trap has to be the conditional shape. With the guard the program runs; without it
// the free of the module constant segfaults. IF THE WIDENING DOES NOT APPLY, OR THE UNGUARDED BUILD
// DOES NOT DIE, THIS TEST FAILS WITH THE REASON - it never skips, because a control that skips itself
// in an environment it does not understand is not a control.
// THE SITE THIS WIDENS MOVED on 1 Jan: the decimal free site's condition is now a named predicate
// (decInitFresh, which also admits a negation), so the control widens THAT rather than re-deriving the
// inline test it replaced. The property is unchanged - a free site that accepts any decimal-init let -
// and the assertion below still fails loudly if the text moves again.
const WIDEN_FROM = '            && decInitFresh) this.frees().push({ name: s.name, decBlock: true });';
const WIDEN_TO = '            ) this.frees().push({ name: s.name, decBlock: true });';
const GUARD_LINE = 'if (f.decBlock) return `call void @ruu_rt_dec_free(ptr ${v0})`;';

const variant = (dropGuard) => {
  const d = dir();
  // Hardlinked, because a copy is 51 MB of compiler/ and the only file this control edits is the one
  // it replaces below - removed first, so the write never goes through the link.
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  let out = readFileSync(p, 'utf8');
  assert.equal(out.split(WIDEN_FROM).length - 1, 1, 'the decimal free site moved, so this control no longer widens anything - rewrite it against the new site');
  out = out.replace(WIDEN_FROM, WIDEN_TO);
  if (dropGuard) {
    assert.equal(out.split(`${GUARD_LINE}\n`).length - 1, 1, 'the decBlock branch moved, so this control no longer removes the guard - rewrite it');
    out = out.split(`${GUARD_LINE}\n`).join('');
  }
  rmSync(p);
  writeFileSync(p, out);
  const b = spawnSync(process.execPath, [join(d, 'bin/ruu.js'), 'build', join(FIX, 'trap_if.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `the widened variant must build: ${b.stdout}${b.stderr}`);
  return spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
};

test('the immortal bit refuses a free of a hoisted literal', { skip: !zigOk && 'no zig' }, () => {
  const guarded = variant(false);
  assert.equal(guarded.status, 0, `with the free widened to name a literal-init let the guard must refuse it and the program must run: ${guarded.stdout}${guarded.stderr}`);
  const unguarded = variant(true);
  assert.notEqual(unguarded.status, 0, 'with the decBlock branch removed the same program must die on the free of the module constant, and it exited 0 - so the bit is not what is holding the line and this control must not be trusted until that is explained');
});

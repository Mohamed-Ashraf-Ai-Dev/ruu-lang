import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A BY-VALUE STRING PARAMETER FORWARDED TO A CALLEE THAT HANDS IT STRAIGHT BACK: one block per call.
//
// `fn via(k: string) { let t = idf(k); }` where `fn idf(s: string) -> string { return s; }`. The
// caller builds the temporary, `via` hands it to `idf`, `idf` returns the same pointer, and `via`
// drops the result. Nothing keeps the block, and neither side frees it.
//
// THE MECHANISM, measured rather than read: the caller's free of a by-value string temporary is armed
// by nonRetainingBorrowParam (llvm.js), and that walk vetoes any parameter handed to another call -
// "a callee that stores, returns or hands on the pointer" is not authorised, and the comment beside it
// called the resulting leak "the safe direction". Forcing that predicate to return false turns the
// clean control below into this leak (1 -> 101 blocks per 100 calls), which is how the owner of the
// decision was named; forcing stringParamNotKept false moves nothing, so that predicate is not in this
// path. The fix widens the existing pass-back proof (passthroughParamReturn, which already answered
// this question for a $owned aggregate) to a by-value string, and tracks the pass-back binding as an
// alias of the parameter so a return, a store or a hand-off of the alias still vetoes.
//
// THE LANGUAGE NOW HAS A WORD FOR THIS, AND IT IS NOT THIS FIX. `borrowed` on a parameter is a
// promise the checker enforces - the callee may read, measure, compare and pass the value on, and may
// not keep it - and a reader could reasonably expect the annotation to be enough. Measured on
// da81815c, the commit that added it: `fn via(borrowed k: string) { let t = idf(k); }` still reads 101
// blocks per 100 calls, the same as the unannotated shape. The modifier constrains the CALLEE; the
// caller's free still comes from the body walk, and with this fix the same annotated program reads 1.
// So the two are complementary and neither replaces the other: the modifier is a promise, the walk is
// what turns the promise into a free.
//
// THE THREE ROWS ARE THE WHOLE SHAPE, and the middle one is what stops the row from being read as
// "all by-value strings leak": a literal argument does not leak, because it is static bytes nobody
// frees, and the escaping pass-back must NOT be freed, because the block leaves the caller's frame.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_forward_leak');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-sfl-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
// MALLOC_CHECK_ and MALLOC_PERTURB_ make a wrong free loud: the run must exit 0, not merely print.
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};

// 1 block is the runtime's own 4096-byte arena, present in every program in this suite. One block per
// call on top of it is the leak: 2001 and 4001 at the two sizes, which is what this row read before
// the fix and what it is here to keep from coming back.
test('a by-value string forwarded to a callee that hands it back is flat, not a block a call', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`forward_${n}`), so);
    assert.equal(out, 'done\n', `forward_${n} output`);
    assert.equal(blocks, 1, `forward_${n}: the caller's temporary is freed, so only the runtime arena is live`);
  }
});

// THE CONTROL, and it passes before and after the fix: the same body with the call removed. It is the
// row that says the counter can see a by-value string temporary being released at all.
test('the same body without the call frees its temporary at both sizes', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`control_${n}`), so);
    assert.equal(out, 'done\n', `control_${n} output`);
    assert.equal(blocks, 1, `control_${n}: flat`);
  }
});

// THE ESCAPING PASS-BACK, which must NOT be freed: `keep` returns what `idf` handed back, so the
// block outlives the caller's frame. This row asserts the program's behaviour rather than a block
// count on purpose - it is the guard against a fix that over-frees, and a wrong free shows up here as
// a crash or a wrong string under MALLOC_CHECK_/MALLOC_PERTURB_ rather than as a number.
// IT CARRIES NO BLOCK A CALL, measured at cd0ac1bf on the llvm backend with the live counter:
// escape_2000 reads 1 block / 4,096 B live at exit with 4,002 allocations, and the same fixture with
// the loop bound at 4,000 reads 1 block with 8,002 - the runtime's own arena and nothing else - and
// the program still prints `k0 / k1000 / done` and exits 0 under MALLOC_CHECK_=3 and
// MALLOC_PERTURB_=165. A plain returned concat (`fn mk(i: int64) -> string { return "x" +
// to_string(i); }`, called in a loop) reads 1 block / 4,004 allocations at 2,000 calls too, so the
// returned-string path this note used to point at shows no leak on that shape either. An earlier
// version of this comment said the row "still carries one block a call"; that was false at cd0ac1bf.
test('a pass-back that escapes is not freed: the caller keeps the block it returned', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  const { out } = run(build('escape_2000'), so);
  assert.equal(out, 'k0\nk1000\ndone\n', 'the escaped string is still readable after the call');
});

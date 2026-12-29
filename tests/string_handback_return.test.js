// A BY-VALUE STRING FORWARDED THROUGH A CALL THAT HANDS IT BACK LEAKS AT A RETURN SITE.
//
// `fn idf(s: string) -> string { return s; }` and `fn via(k: string) -> string { return idf(k); }`.
// The caller builds the temporary, via hands it to idf, idf returns the same pointer, via returns it,
// and the caller drops it. Measured before this fix on 4c5c7ed4: the discarded form read
// LIVE total=100001 at n=100,000 (one block a call) and the binding form beside it read 1.
//
// THE TWO BLOCKERS WERE BOTH CALLEE-SIDE, and the pair is why this row is one proof and not two:
//   (a1) the body walk (nonRetainingBorrowParam) had no Return case, so idf's `return s` reached the
//        generic `if (isP(n))` branch and idf was recorded as KEEPING its parameter - a wrong fact
//        handed to the veto, not a missing question;
//   (a2) both passthrough predicates required every return value to be a bare parameter path, so
//        `return idf(k)` made via a non-passthrough and the caller never learned the result was its
//        own temporary.
// Fixing (a1) ALONE is the dangerous state, and the second test below is what says so: with idf
// answerable the caller frees its temporary, and if via is still not a passthrough the consumed form
// binds a block that has just been freed - `let r = via(s); print(len(r))` reads a garbage length.
// Measured in that half-fixed state: the discarded form went flat and the consumed form printed a
// constant 6 bytes a call instead of the real lengths. That is why (a1) and (a2) land together.
//
// THE THIRD CHANGE IS AT THE CALL SITE, and it is the one the consumed form forced: when the callee
// is a passthrough of this argument, the result carries the block and the temporary is NOT freed
// here as well. Without it the fix is a double free of the same block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_handback_return');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-hbr-')); dirs.push(d); return d; };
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
// The length of "k" + to_string(i) summed over 0..n-1, written as arithmetic so the expected answer
// follows the fixture rather than being a recorded number.
const lenSum = (n) => {
  let total = 0;
  for (let i = 0; i < n; i++) total += 1 + String(i).length;
  return total;
};

// ONE BLOCK IS THE RUNTIME'S OWN 4096-BYTE ARENA, present in every program in this suite. One block
// per call on top of it is this row: 2,001 and 4,001 before the fix.
test('a by-value string handed back through a call is flat when the result is discarded', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`ret_discard_${n}`), so);
    assert.equal(out, 'done\n', `ret_discard_${n} output`);
    assert.equal(blocks, 1, `ret_discard_${n}: the result carries the caller\'s block, so only the arena is live`);
  }
});

// THE CONSUMED FORM, and the reason it exists: a fix that frees the temporary and hands back its
// pointer reads a wrong length here (a constant, or garbage) or aborts under MALLOC_CHECK_=3. It must
// print the real sum and stay at one block, which is "not freed twice" and "not leaked" at once.
test('a by-value string handed back through a call keeps its length when the result is consumed', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const { out, blocks } = run(build(`ret_consumed_${n}`), so);
    assert.equal(out, `${lenSum(n)}\n`, `ret_consumed_${n}: the bound result is the caller\'s own string, not a freed block`);
    assert.equal(blocks, 1, `ret_consumed_${n}: one owner, freed once`);
  }
});

// THE CONTROLS, which pass before and after this change: the binding form and the literal argument.
// A fix that moves either of them is a different fix.
test('the controls do not move: the binding form and a literal argument stay at one block', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const name of ['ctrl_binding_2000', 'ctrl_literal_2000']) {
    const { out, blocks } = run(build(name), so);
    assert.equal(out, 'done\n', `${name} output`);
    assert.equal(blocks, 1, `${name}: flat, as it was before this change`);
  }
});

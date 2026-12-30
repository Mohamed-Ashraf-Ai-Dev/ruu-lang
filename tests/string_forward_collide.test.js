// A CLOSURE PARAMETER THAT SPELLS THE CALLEE'S BY-VALUE PARAMETER IS NOT A USE OF IT.
//
// `fn via(k: string) { let f = |k: int64| -> int64 { return k + 1; }; let t = idf(k); }` beside
// tests/string_forward_leak/forward_2000.ruu. The closure captures nothing, so it cannot reach the
// parameter `k` - but nonRetainingBorrowParam0's Borrow/Closure branch compared the bare NAME, saw
// `k` inside the closure, and refused the non-retaining proof. The caller's temporary was then never
// freed: 1.00 block / ~5.4 B a call, measured (2,001 blocks / 14,986 B at n=2,000 against 1 / 4,096
// for the same program with the closure's parameter renamed `z`). The branch now asks the question
// the checker already answers - does the closure CAPTURE the parameter - and stops at the closure,
// which is the same predicate the other proofs in llvm.js use.
//
// BOTH HALVES ARE PINNED, because either alone is a trap: the RATE (a withheld free reads one block
// a call) and the ANSWER (the program's own output). The renamed fixture is the control that keeps
// the assertion about the NAME and not about closures in general: if a future change refuses every
// closure, it goes red here rather than passing quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/string_forward_leak');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-sfc-')); dirs.push(d); return d; };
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
  return { out: r.stdout, blocks: Number(m[1]) };
};

test('a closure parameter that spells a by-value parameter does not block its free', { skip: !zigOk && 'no zig' }, () => {
  const so = shim();
  for (const n of [2000, 4000]) {
    const c = run('collide_2000', n, so);
    assert.equal(c.out, 'done\n', `collide_2000 at n=${n}: output`);
    assert.equal(c.blocks, 1, `collide_2000 at n=${n}: the caller's temporary must be freed; ${c.blocks - 1} block(s) stayed live`);
    const r = run('collide_2000_renamed', n, so);
    assert.equal(r.out, 'done\n', `collide_2000_renamed at n=${n}: output`);
    assert.equal(r.blocks, 1, `collide_2000_renamed at n=${n}: the control must stay flat; ${r.blocks - 1} block(s) stayed live`);
  }
});

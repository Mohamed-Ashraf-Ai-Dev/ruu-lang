// A NAME IS NOT A BINDING. Two shapes, one cause: a closure parameter that spells the same as a
// local in scope. The checker now records which binding each Path names (stage 1, no behaviour
// change) and the for-loop's live-read condition compares BINDINGS (stage 2).
//
//   shadow-for      a closure inside a for body whose parameter shadows the iterated Vec. The body
//                   cannot touch the Vec, so the loop reads it live: 1.00 allocation an iteration
//                   instead of 2.00 (the snapshot and its buffer). On cd0ac1bf: 10,004 at n=2,000
//                   and 20,004 at n=4,000; after: 6,004 and 12,004. The printed total is unchanged.
//   shadow-closure  the same shadowing on a closure bound beside a struct local. CONVERTED (stage 3):
//                   the free proof's Borrow/Closure branch now asks the capture predicate the rest of
//                   the file uses - does this closure CAPTURE the binding - and stops at the closure
//                   instead of walking its body, because the parameter's own Path was counting as a
//                   mention (2 mentions against 1 allowed, with the veto already lifted). Measured on
//                   this tree: 1.00 block / 8.00 B an iteration before, 0.00 after. The answer is
//                   asserted as well, because the failure this row can produce is a WRONG free, not
//                   a missing one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/closure-shadow');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-closhadow-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, n, so, expectAnswer) {
  const d = tempDir();
  const raw = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  writeFileSync(join(d, 'main.ruu'), raw.replace('i < 2000', `i < ${n}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(d, 'main.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], {
    encoding: 'utf8',
    env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165', MALLOC_CHECK_: '3' },
  });
  assert.equal(r.status, 0, `${name}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const said = new RegExp(`done ${name} (\\d+)`).exec(r.stdout);
  assert.ok(said, `${name}: no summary line: ${r.stdout}`);
  assert.equal(Number(said[1]), expectAnswer(n), `${name}: answered ${said[1]}, not ${expectAnswer(n)} for n=${n}`);
  const m = /LIVE total=(\d+) bytes=(\d+)[^\n]*/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  const al = /allocs=(\d+)/.exec(m[0]);
  assert.ok(al, `${name}: the counter line carries no allocation count: ${m[0]}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), allocs: Number(al[1]) };
}

test('a shadowing closure parameter is not a use of the shadowed binding', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test guards a loop read and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // THE CONVERTED SITE. The answer is 1 + 2 per iteration; the assertion that fails before stage 2
  // is the allocation rate: 5.00 allocations an iteration on cd0ac1bf (the snapshot and its buffer
  // are two of them) against 3.00 after.
  const a = run('shadow-for', 2000, so, (k) => 3 * k);
  const b = run('shadow-for', 4000, so, (k) => 3 * k);
  const perAlloc = (b.allocs - a.allocs) / 2000;
  assert.equal(perAlloc.toFixed(2), '3.00', `shadow-for: ${perAlloc} allocations an iteration - the loop is still walking a snapshot of a Vec the body never touches`);
  // THE CONVERTED SHAPE. The proof asks whether the closure CAPTURES the binding and stops at the
  // closure, so the parameter's own name no longer counts as a use of the local and the struct's
  // block is freed at the end of every pass. 1.00 block / 8.00 B an iteration before this, 0.00
  // after. The answer is asserted too: the failure this shape can produce is a WRONG free, and a
  // wrong free reads back perturbed bytes rather than failing to build.
  const c = run('shadow-closure', 2000, so, (k) => 4 * k);
  const d2 = run('shadow-closure', 4000, so, (k) => 4 * k);
  const perBlocks = (d2.blocks - c.blocks) / 2000;
  assert.equal(perBlocks.toFixed(2), '0.00', `shadow-closure: ${perBlocks} blocks per iteration - the struct local must be freed at the end of every pass now that the proof asks the capture predicate instead of comparing the name; a non-zero rate means the closure branch did not convert`);
});

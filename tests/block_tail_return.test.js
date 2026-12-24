import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A body whose last expression is the value, with no `return` keyword, is a way out of the function
// exactly like `return` is. freshStringReturn collected Return nodes and never the body's tail, so
// `fn tail(n) -> string { to_string(n * 3) }` was not a fresh-string return: the caller did not take
// ownership and one string leaked per call, while the same body written `return to_string(n * 3);`
// was freed. Two spellings of one value disagreed.
//
// THE HALF THAT IS FIXED IS PINNED HERE, AND THE HALF THAT IS NOT IS NAMED HERE.
//
//   fixed     kw_*       the same body written with `return`: 0 blocks and 0 bytes per iteration
//                        over 2,000 extra iterations, measured 2 blocks / 4,112 B at both sizes
//                        (the runtime floor of 1 block / 4,096 B plus the 16 B Result cell).
//   open      tail_*     THE CLAIM THAT THIS WAS OPEN IS CORRECTED, AND THE CORRECTION IS THE
//                        MEASUREMENT. This header said from the day it was written that the block
//                        tail read 1.00 block / 5.33 B per iteration and that its count test stayed
//                        on the branch carrying the fix. Measured on a76eb528 - the base that
//                        carried that sentence - and again on 79f86baa: tail_2000 and tail_4000
//                        read 1 block / 4,096 B at BOTH sizes under the counter, which is the
//                        runtime baseline and 0.00 per iteration. There is no commit to name
//                        because no commit closed it: the number was never true of this fixture,
//                        and the count test the header promised was never in the tree. The second
//                        test below now measures it, so the claim cannot drift back.
//   control   path_tail  a body whose tail is a PATH hands back memory the caller already owns, so
//                        the caller must not free the result; the strings have to print under
//                        perturbing glibc.
//
// Nothing here is skipped and nothing expects a failure: a toolchain that is missing fails the run
// rather than turning the file green without measuring.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/block_tail_return');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-bt-')); dirs.push(d); return d; };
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
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', ...(so ? { LD_PRELOAD: so } : {}) },
  });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};

test('a string returned with the `return` keyword is owned by the caller: 0 blocks per call at two counts', () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the returned string and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const a = run(build('kw_2000'), so);
  const b = run(build('kw_4000'), so);
  assert.equal(a.out.trim(), 'acc=7628', 'the 2000-iteration run prints its own answer');
  assert.equal(b.out.trim(), 'acc=16294', 'the 4000-iteration run prints its own answer');
  assert.equal(b.blocks - a.blocks, 0, `the returned strings added ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `the returned strings added ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

test('the block-tail body frees the strings it was handed, and its own count is flat at two sizes', () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the returned string and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const out = build('tail_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  const body = ir.slice(start, ir.indexOf('\n}', start));
  assert.ok((body.match(/call void @ruu_rt_free\(/g) ?? []).length >= 2, 'main frees the strings it was handed');
  // THE COUNT, which this file said it was waiting for and never measured: two sizes, and the
  // difference over the extra 2,000 iterations is zero. Measured 2026-12-24 on a76eb528 and on
  // 79f86baa: 1 block / 4,096 B at both n, the runtime baseline.
  const so = shim();
  const a = run(build('tail_2000'), so);
  const b = run(build('tail_4000'), so);
  assert.equal(b.blocks - a.blocks, 0, `the block-tail body added ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `the block-tail body added ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

test('a block-tail path is not claimed as fresh and its memory is not freed early', () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the returned string and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const r = run(build('path_tail'), shim());
  assert.equal(r.out, 's=5\nt=5\n', 'both strings print after the callee returned a path');
});

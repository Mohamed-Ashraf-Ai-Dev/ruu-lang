import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A body whose last expression is the value, with no `return` keyword, is a way out of the function
// exactly like `return` is. freshStringReturn collected Return nodes and never the body's tail, so
// `fn tail(n) -> string { to_string(n * 3) }` was not a fresh-string return: the caller did not take
// ownership and one string leaked per call, while the same body written `return to_string(n * 3);`
// was freed. Two spellings of one value disagreed.
//
// tail_*   2000 and 4000 iterations, each calling a block-tail body and a `return` body once, and
//          summing their lengths so both values are used. Base: 1.00 block and 5.33 B per iteration.
// path_tail  the control. A body whose tail is a path hands back memory the caller already owns, so
//          the caller must not free the result; the strings have to print under perturbing glibc.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const FIX = new URL('./block_tail_return/', import.meta.url).pathname;
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-bt-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const llvm = getBackend('llvm');
const haveLlvm = llvm.available().ok;
const skip = haveLlvm ? {} : { skip: `llvm backend unavailable: ${llvm.available().reason}` };

const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [BIN, 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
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
  return { out: r.stdout, blocks: m ? Number(m[1]) : null, bytes: m ? Number(m[2]) : null };
};

test('a string returned as the block tail is owned by the caller: 0 blocks per call at two counts', skip, () => {
  const so = shim();
  const a = run(build('tail_2000'), so);
  const b = run(build('tail_4000'), so);
  assert.equal(a.out.trim(), 'acc=15256', 'the 2000-iteration run prints its own answer');
  assert.equal(b.out.trim(), 'acc=32588', 'the 4000-iteration run prints its own answer');
  assert.equal(b.blocks - a.blocks, 0, `the returned strings added ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `the returned strings added ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

test('the block-tail body and the return body now cost the same', skip, () => {
  const out = build('tail_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  const body = ir.slice(start, ir.indexOf('\n}', start));
  // two frees of the two received strings per iteration is what the loop body must hold; the exact
  // count is pinned by the count test above, so here only that both calls' results are freed.
  assert.ok((body.match(/call void @ruu_rt_free\(/g) ?? []).length >= 2, 'main frees the strings it was handed');
});

test('a block-tail path is not claimed as fresh and its memory is not freed early', skip, () => {
  const r = run(build('path_tail'));
  assert.equal(r.out, 's=5\nt=5\n', 'both strings print after the callee returned a path');
});

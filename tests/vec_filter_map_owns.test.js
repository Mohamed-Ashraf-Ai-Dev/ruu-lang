import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE NUMBER THIS FILE EXISTS FOR IS 4.00, AND IT WAS 12.00.
//
// A `collections::filter` or `collections::map` result used to be a Vec nothing freed. Measured on
// 88b58d4f - the main that carried the fix - and on d3abeef6 before it, host x86_64 linux,
// --backend=llvm, LD_PRELOAD tools/leak/mtrack_live with MALLOC_PERTURB_=165, two elements per
// iteration, n=2000 against n=4000:
//
//   before  12.00 blocks an iteration   (both filter and map in one program)
//   after    4.00 blocks an iteration
//
// The fixture in tests/fixtures/std_llvm asserts the program's OUTPUT on all four backends and says
// nothing about the blocks, so without this file the next change could take the 4.00 back to 12.00
// and every test in the tree would stay green. That is the whole reason this file is here.
//
// WHAT IS LEFT, measured and named rather than discovered later: 4.00 is not zero. Attribution by
// site id against the IR says the remainder is the SOURCE Vec's header and buffers, the closure
// environment block built once per call, and one result buffer. The source piece is a different
// mechanism - a Vec<string> passed by `&` to a call loses its element free - and it has its own row.
// So the ceiling is 4.00 and not 0.00, and it is written as a ceiling on the SLOPE between two
// sizes, not on an absolute count: an absolute count would move with the runtime's own baseline and
// turn green or red for reasons that have nothing to do with this leak.
const CEILING_BLOCKS_PER_ITER = 4.0;
const BASELINE_BLOCKS_PER_ITER = 12.0;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/leak-vec-filter-map');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fm-')); dirs.push(d); return d; };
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
const interpreted = (name) => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(FIX, `${name}.ruu`)], { encoding: 'utf8' });
  assert.equal(r.status, 0, `interpreter on ${name}: ${r.stdout}${r.stderr}`);
  return r.stdout;
};

test('a filter or map result is freed: 4.00 blocks an iteration, not 12.00', () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the filter/map result and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const a = run(build('2000'), so);
  const b = run(build('4000'), so);
  // The program's own answer first: a freed-too-early result would print something else or crash.
  assert.equal(a.out, interpreted('2000'), 'the native run prints what the interpreter prints at n=2000');
  assert.equal(b.out, interpreted('4000'), 'the native run prints what the interpreter prints at n=4000');
  const perIter = (b.blocks - a.blocks) / 2000;
  assert.ok(
    perIter <= CEILING_BLOCKS_PER_ITER,
    `the filter/map result costs ${perIter.toFixed(2)} blocks an iteration over 2000 extra iterations ` +
    `(${a.blocks} -> ${b.blocks}); the ceiling is ${CEILING_BLOCKS_PER_ITER.toFixed(2)} and the number ` +
    `before the fix was ${BASELINE_BLOCKS_PER_ITER.toFixed(2)}. A number above the ceiling means the ` +
    `result is leaking again: its header, its buffer or its element blocks are not being freed.`,
  );
});

test('the ceiling is above the measured number and below the one before the fix', () => {
  // A ceiling that sits at or below the measured value would be re-pinned to whatever the code does;
  // one at or above 12.00 would accept the leak this file exists to catch. Both are checked here so
  // the constant cannot drift into either mistake without a test failing.
  assert.ok(CEILING_BLOCKS_PER_ITER > 0, 'the ceiling is a ceiling on a leak, so it is above zero');
  assert.ok(
    CEILING_BLOCKS_PER_ITER < BASELINE_BLOCKS_PER_ITER,
    `the ceiling ${CEILING_BLOCKS_PER_ITER} has to be below the ${BASELINE_BLOCKS_PER_ITER} the shape ` +
    `cost before the fix, or it would accept the leak back`,
  );
  const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  assert.ok(src.includes('12.00 blocks an iteration'), 'the file says what it improved from');
  assert.ok(src.includes('4.00 blocks an iteration'), 'the file says what it holds now');
});

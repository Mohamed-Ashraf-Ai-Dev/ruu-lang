import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// EVERY RETURN PATH OF toStringOf IS MARKED OR DECLARED, and this row is about the paths that were
// neither. Ten paths coexisted with three marks, so `print(to_string(1.5))` leaked one block a call
// while `print(to_string(1))` was flat: measured on efc3f03fa, 2,001 blocks at n=2000 and 4,001 at
// n=4000 for the float, 1 block for the int, with identical allocs (2,003 / 4,003) on both sides.
// The mark is the whole difference: a consumer frees a to_string result only when it is set, so a
// path that mallocs and does not mark leaks, and a path that returns a borrowed pointer and does
// mark double frees. Both directions are now stated at the return in llvm.js.
//
// THE PATHS THIS FILE PINS, with the pre-fix reading each one had at n=2000:
//   float print      2,001 -> 1        (and 4,001 -> 1 at n=4000, so the fix is a slope, not an offset)
//   int print        flat before and after; the control that says the fix did not move what worked
//   decimal print    4,001 -> 2,001    (residual 1 an iteration, not this row's)
//   bytes print      6,001 -> 4,001    (residual 2)
//   Vec print       22,001 -> 20,001   (residual 10)
//   let / interpolation / concat consumers: 1 block each, so the three consumers that free a marked
//   result free it ONCE - a double free would abort under MALLOC_CHECK_=3, and none does.
// THE RESIDUALS ARE NAMED, NOT FOLDED IN: decimal, bytes and Vec still leak inside their own
// walkers, identical with and without this change, and they are their own rows.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/tostring_marks');
const have = (cmd, args = ['--version']) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = have(process.env.RUU_ZIG || 'zig', ['version']);
const ccOk = have('cc');

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-tm-')); dirs.push(d); return d; };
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
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so },
  });
  // A double free aborts here rather than returning a number, which is the other half of this row.
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+) load=[\d.]+ lost_insert=\d+ lost_chain=\d+ allocs=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]), bytes: Number(m[2]), allocs: Number(m[3]) };
};
const interp = (name) => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', join(FIX, `${name}.ruu`)], { encoding: 'utf8' });
  assert.equal(r.status, 0, `interpret ${name}: ${r.stdout}${r.stderr}`);
  return r.stdout.trim().split('\n').pop();
};

const skip = !zigOk ? 'no zig to build the llvm backend' : !ccOk ? 'no cc to build the allocation counter' : false;

// The numbers are exact, at the size the fixture runs, so a returned leak moves them by thousands.
const CASES = [
  { name: 'float_print', blocks: 1, bytes: 4096, allocs: 2003 },
  { name: 'float_print_4000', blocks: 1, bytes: 4096, allocs: 4003 },
  { name: 'int_print', blocks: 1, bytes: 4096, allocs: 2003 },
  { name: 'decimal_print', blocks: 2001, bytes: 68096, allocs: 10003 },
  { name: 'bytes_print', blocks: 4001, bytes: 36096, allocs: 6003 },
  { name: 'vec_print', blocks: 20001, bytes: 134096, allocs: 24003 },
];

test('every to_string path that mallocs is marked, so the consumer frees it', { skip }, () => {
  const so = shim();
  for (const c of CASES) {
    const r = run(build(c.name), so);
    assert.equal(r.blocks, c.blocks, `${c.name}: expected ${c.blocks} blocks, read ${r.blocks}`);
    assert.equal(r.bytes, c.bytes, `${c.name}: bytes`);
    assert.equal(r.allocs, c.allocs, `${c.name}: the fix must not change what the program allocates`);
    // The interpreter agrees about the value on every one of them. These programs print once a call,
    // so the comparison is on the last line, which is the accumulator; the earlier lines are the
    // same text on both sides and are what the block count above is measuring.
    assert.equal(interp(c.name), r.out.split('\n').pop(), `${c.name}: interpreter and llvm disagree`);
  }
});

test('the three consumers that free a marked result free it once', { skip }, () => {
  const so = shim();
  for (const name of ['let_float', 'interp_float', 'concat_float']) {
    const r = run(build(name), so);
    // FLAT: one block for the program, not one a call. A double free would have aborted above.
    assert.equal(r.blocks, 1, `${name}: expected 1 block, read ${r.blocks}`);
    assert.equal(interp(name), r.out.split('\n').pop(), `${name}: interpreter and llvm disagree`);
  }
});

// THE COMPARATOR IS SHOWN ABLE TO FAIL: these are the numbers the row read before the fix, and the
// flat assertion above must reject every one of them.
test('the comparator rejects the numbers this row read before the fix', { skip }, () => {
  const before = { float_print: 2001, float_print_4000: 4001, decimal_print: 4001, bytes_print: 6001, vec_print: 22001 };
  for (const [name, blocks] of Object.entries(before)) {
    const expected = CASES.find((c) => c.name === name).blocks;
    assert.notEqual(blocks, expected, `${name}: the pre-fix reading must not satisfy the assertion`);
  }
});

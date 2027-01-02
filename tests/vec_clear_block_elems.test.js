import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// clear() ON A Vec OF A BLOCK PRIM FREES THE ELEMENT BLOCKS, and this row is about ORDER rather than
// about a missing function. #655 (82ed9867) added the element free a Vec<string> was missing, but
// that free is the BLOCK-END walk: it reads the vec's CURRENT length and frees the slots under it.
// clear() zeroes the length and keeps the buffer and the header, so by the time the block-end walk
// runs there is nothing left for it to see and every pushed block is unreachable. Same file,
// different walk, and the order is what hid the leak.
//
// The function the arm selects already existed: ruu_rt_vec_clear_elems frees every slot as a flat
// block and zeroes the length, which is this family's case verbatim. Before the arm clearPlan's
// first guard (`elem.k !== 'named'`) returned null for a prim element, so clear() fell through to
// the bare length store.
//
// THE FAMILY, NOT ONE MEMBER. string, bytes, secure_id, proof, verified, secret and decimal are all
// one heap block per element and all prims, so an arm written for string alone left the rest on the
// same silent path. ownsBlockPrimName in llvm.js decides the list once, and this file pins the three
// members a program can build here.
//
// THE NUMBERS THIS ROW READ BEFORE THE FIX, kept so a regression fails here rather than in a profile:
//   string_clear   n=2000 4,001 blocks / 27,876 B    n=4000 8,001 / 53,876
//   bytes_clear    n=2000 8,001 blocks / 74,096 B    (measured on efc3f03fa, no arm)
//   decimal_clear  n=2000 14,001 blocks / 452,096 B  (measured on efc3f03fa, no arm)
// The controls below are the same programs with the clear() line removed, and their numbers do not
// move with the fix: that is what says the counter is measuring clear() and not the fixture.
//
// A RESIDUAL IS NAMED, NOT FOLDED IN. After the fix bytes still reads 2 blocks an iteration and
// decimal 5, identical with and without clear(), so those blocks are not clear()'s and are not
// claimed here; they are their own rows.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/vec_clear_block_elems');
const have = (cmd, args = ['--version']) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = have(process.env.RUU_ZIG || 'zig', ['version']);
const ccOk = have('cc');

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vcb-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name, fixture = FIX) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixture, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so },
  });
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

// One row per family member. `cleared` is the pair after the fix, `control` the same program with
// the clear() line removed, and both are exact so a return of the leak moves the number by thousands.
// THE DECIMAL ROW'S RESIDUAL MOVED WHEN THE LITERAL HOIST LANDED, and the numbers below are that
// re-measurement rather than a re-pin. The invariant this row exists for - cleared against control,
// 4,000 blocks at both n - is the same on both trees. What moved is the residual the comment above
// already says is not claimed here: the decimal fixture evaluates four literals an iteration
// (1.5d, 2.25d, -1.5d, 0d), each of them allocated a block per evaluation and never freed it, so the
// row carried 4 blocks and 128 B an iteration that were the literal's leak and not clear()'s. The
// hoist builds a literal once for the program and that leak goes with it:
//   before (28815d17): clear n=2000 10,001 blocks / 324,096 B / allocs 18,003; n=4000 20,001 / 644,096 / 36,003; control 14,001
//   after  (d6351fc4): clear n=2000  2,001 blocks /  68,096 B / allocs 10,003; n=4000  4,001 / 132,096 / 20,003; control  6,001
// Both rows measured under the same counter on both trees, cold. The difference cleared-minus-control
// is 4,000 blocks on both trees, so this row still says what it was written to say: clear() frees the
// two element blocks. The 4-blocks-an-iteration literal leak it used to carry now has its own number
// here instead of hiding inside this one.
const CASES = [
  { member: 'string', cleared: { n2000: 1, n4000: 1 }, bytes2000: 4096, control: 1, allocs: [12003, 24003], out: ['0', '0'], controlOut: '4000' },
  { member: 'bytes', cleared: { n2000: 4001, n4000: 8001 }, bytes2000: 28096, control: 8001, allocs: [12003, 24003], out: ['0', '0'], controlOut: '4000' },
  { member: 'decimal', cleared: { n2000: 2001, n4000: 4001 }, bytes2000: 68096, control: 6001, control4000: 12001, gap: { n2000: 4000, n4000: 8000 }, allocs: [10003, 20003], out: ['0', '0'], controlOut: '4000' },
];

for (const c of CASES) {
  test(`clear() on a Vec<${c.member}> frees the element blocks`, { skip }, () => {
    const so = shim();
    const a = run(build(`${c.member}_clear`), so);
    const b = run(build(`${c.member}_clear_4000`), so);
    assert.equal(a.blocks, c.cleared.n2000, `${c.member} n=2000: expected ${c.cleared.n2000} blocks, read ${a.blocks}`);
    assert.equal(b.blocks, c.cleared.n4000, `${c.member} n=4000: expected ${c.cleared.n4000} blocks, read ${b.blocks}`);
    assert.equal(a.bytes, c.bytes2000);
    // The allocations are unchanged by the fix, which is what makes the drop in blocks a free rather
    // than a removal: both sizes, against the numbers the row recorded.
    assert.equal(a.allocs, c.allocs[0], 'the fix must not change what the program allocates');
    assert.equal(b.allocs, c.allocs[1], 'the fix must not change what the program allocates');
    // The interpreter agrees about the value: len after clear() is 0.
    assert.equal(interp(`${c.member}_clear`), c.out[0]);
    assert.equal(interp(`${c.member}_clear_4000`), c.out[1]);
    // The control keeps both elements, so its number is the pre-fix one and must not move.
    const ctl = run(build(`${c.member}_no_clear`), so);
    assert.equal(ctl.blocks, c.control, `${c.member} control: expected ${c.control} blocks, read ${ctl.blocks}`);
    assert.equal(interp(`${c.member}_no_clear`), c.controlOut);
    // THE INVARIANT, STATED AS A DIFFERENCE WHERE THE ROW HAS ONE. Clearing a Vec of this member
    // frees its element blocks, so the cleared run is the control minus exactly the blocks it
    // released, at both sizes. An absolute block count is a claim about the whole compiler at that
    // moment: it moves when an unrelated leak is fixed, which is what the decimal literal hoist did
    // by stopping four blocks an iteration from being allocated and never freed. The difference
    // survives that and still fails if clear() stops freeing.
    if (c.gap) {
      const ctl4 = run(build(`${c.member}_no_clear_4000`), so);
      assert.equal(ctl4.blocks, c.control4000, `${c.member} control n=4000: expected ${c.control4000} blocks, read ${ctl4.blocks}`);
      assert.equal(ctl.blocks - a.blocks, c.gap.n2000, `${c.member} n=2000: clear() must free ${c.gap.n2000} blocks against the control, freed ${ctl.blocks - a.blocks}`);
      assert.equal(ctl4.blocks - b.blocks, c.gap.n4000, `${c.member} n=4000: clear() must free ${c.gap.n4000} blocks against the control, freed ${ctl4.blocks - b.blocks}`);
    }
  });
}

// THE FIXTURE #655 ADDED RUNS BUT ASSERTS NOTHING, so its pair is pinned here too. A FIXTURE THAT
// RUNS IS NOT A FIXTURE THAT ASSERTS: llvm_sweep.test.js and conformance-sweep.test.js enumerate
// tests/fixtures/std_llvm with readdirSync, so every .ruu in it executes on every run, and executing
// is what makes the directory look covered. Neither sweep compares a number, so the 12.00 -> 4.00
// blocks an iteration that 82ed9867 was written for had no guard on main: a revert of that free
// would have left both sweeps green.
test('the filter/map result keeps its element free, pinned where #655 left it unguarded', { skip }, () => {
  const so = shim();
  const out = build('vec_filter_map_owns', join(root, 'tests/fixtures/std_llvm'));
  const r = run(out, so);
  // 4 blocks an iteration at n=2000, which is what #655's message reports as 4.00. Without that
  // free the same program read 12 blocks an iteration, 24,001 here, so a revert moves this by
  // 16,000 and cannot pass as noise.
  assert.equal(r.blocks, 8001, `the filter/map element free is gone: read ${r.blocks}, #655 recorded 4 blocks an iteration`);
  assert.equal(r.bytes, 276096);
  assert.equal(r.allocs, 28003);
  assert.equal(r.out, '29780');
});

// THE COMPARATOR IS SHOWN ABLE TO FAIL. The numbers above are exact, and the pair below is the pair
// that really occurred on the pre-fix tree, so the assertion that guards the row is exercised against
// a value it must reject rather than only against the value it accepts.
test('the comparator rejects the numbers this row read before the fix', { skip }, () => {
  const before = { string: 4001, bytes: 8001, decimal: 14001 };
  for (const [member, blocks] of Object.entries(before)) {
    const expected = CASES.find((c) => c.member === member).cleared.n2000;
    assert.notEqual(blocks, expected, `${member}: the pre-fix reading must not satisfy the assertion`);
  }
  assert.equal(before.bytes - before.string, 4000, 'the pre-fix slope was 2 blocks an iteration');
});

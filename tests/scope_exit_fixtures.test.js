// Five shapes that a local DECLARED INSIDE A BLOCK or a struct local at an iteration's end never drops,
// and the two controls that say where the fix stops. They are not the return-path family's cases:
// docs/OWNERSHIP-RETURN-PATH.md says a tail is "a return written without the keyword" and the family's
// case list is three EDGES - return, block tail, the Err arm of `?` - which decides ownership of a value
// LEAVING the function. These are scope exit, and the document is right that it does not claim them.
//
// THE ROWS, host x86_64, llvm, release, --cap=args, exact counter tools/leak/mtrack_live.c under
// MALLOC_CHECK_=3 and MALLOC_PERTURB_=165, every run printing its own answer, two sizes each:
//   struct_tail       0.00 blocks /   0.00 B  (was 3.00 / 544.00: the block's Vec local, 24 B header +
//                                              512 B buffer, plus the struct literal's own 8 B block)
//   string_tail       0.00 /   0.00           (was 2.00 / 536.00: 24 B header + 512 B buffer)
//   prim_tail         0.00 /   0.00           THE TYPE CONTROL: the same body with a primitive tail was
//                                              already freed before this fix, so it is the control that
//                                              says the tail's TYPE, not the loop, was the variable
//   tail_outer_string 2.00 / 536.00           DECLARED LEAK: the tail is an index into a Vec the block
//                                              did not build, so freshness is not proved and the block's
//                                              lets still leak - the narrowing, pinned
//   tail_is_local     3.00 / 539.00           DECLARED LEAK AND THE SAFETY CONTROL: the tail IS a string
//                                              the block declared, so flushing would hand back a freed
//                                              block. It must stay unflushed, and its own answer must stay
//                                              right under MALLOC_PERTURB_, which is what a wrong free
//                                              would corrupt
//   two_vecs_string   0.00 /   0.00           (was 404.00 / 5,524.00: two Vec<string> fields, 200 strings
//                                              each, a struct local in a loop - the owned-field walk now
//                                              frees the elements, their buffer and the header)
//   vec_string_field_borrowed 2.00 / 2,072.00 DECLARED LEAK AND THE ELEMENT-OWNERSHIP CONTROL: the field's
//                                              pushes are strings the block did NOT build, so the walk
//                                              refuses that field and only its header and buffer leak.
//                                              THE 2.00 IS NOT A BUG TO BE CLOSED: those strings belong to
//                                              an outer Vec that frees them itself, so freeing them from
//                                              this struct's field would be a DOUBLE FREE of another
//                                              owner's memory - corruption, not a fix. A lane that
//                                              "fixes" this row has broken the compiler, and this row is
//                                              what will say so.
//
// THE LAST SHAPE CANNOT BE MEASURED AT THE STANDARD SIZES, and that is a property of the fixture rather
// than a workaround: at n=2000 against 4000 its live set is about 1.6 million blocks, the counter
// saturates, and it reported 1,609,426 where the slope implies 1,616,007 - a wrong number rather than an
// error, which is worse than a red. It is measured at 500 and 1000, where the counter is under capacity.
//
// WHAT THIS SUITE DOES NOT PROVE, stated because a green suite reads as a complete answer. Every run
// here is under MALLOC_CHECK_=3 with MALLOC_PERTURB_=165 and every row asserts its program's own printed
// answer beside its two-size slope, so BOTH DIRECTIONS ARE WATCHED FOR THE SHAPES THIS SUITE RUNS: a
// block freed twice aborts the process (exit 134) and a value read after its free prints the wrong acc.
// What that does not cover is an ownership disagreement on a path these fixtures never execute - a free
// that is correct for every program here and wrong for another one. That is the case an arena-bounded
// owned-return loop exists for (tests/owned_return_shapes.test.js), and a leak suite cannot reach it,
// because a leak gate measures what is RETAINED and a double free retains nothing.
//
// A DECLARED LEAK IS A MEASUREMENT, NOT A TOLERANCE: a row above zero is what the compiler does today,
// it carries the reason it is still there and what moving it would mean, and it moves only in the commit
// that changes the behaviour - never to make this file green. THE COUNT AND THE REASONS ARE ASSERTED
// BELOW rather than written here, because a number in a comment that nothing checks goes stale the
// moment the table changes: every row above zero must carry a `why`, and the number of them is pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/scope-exit');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-scope-exit-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const ROWS = {
  struct_tail:      { n: 2000, blocks: 0,   bytes: 0,    answer: (k) => `acc ${64 * k}`,  note: 'a block-expression tail that is a struct: the block\'s Vec local and the literal\'s own block are both dropped' },
  string_tail:      { n: 2000, blocks: 0,   bytes: 0,    answer: (k) => `acc ${2 * k}`,   note: 'the same tail as a string' },
  prim_tail:        { n: 2000, blocks: 0,   bytes: 0,    answer: (k) => `acc ${64 * k}`,  note: 'the type control: the same body with a primitive tail, freed before the fix' },
  tail_outer_string:{ n: 2000, blocks: 2,   bytes: 536,  answer: (k) => `acc ${k}`,       note: 'declared leak: the tail is an index into a Vec the block did not build, so it is not proved fresh and the block\'s lets still leak',
    why: 'moving this to zero means flushing a block whose tail may point into it: a freed value handed back, not a fix' },
  tail_is_local:    { n: 2000, blocks: 3,   bytes: 539,  answer: (k) => `acc ${2 * k}`,   note: 'declared leak and safety control: the tail IS a string the block declared, so flushing would hand back a freed block',
    why: 'moving this to zero is a use-after-free by construction: the tail value IS one of the blocks the flush releases' },
  two_vecs_string:  { n: 500,  blocks: 0,   bytes: 0,    answer: (k) => `acc ${400 * k}`, note: 'two Vec<string> fields, 200 strings each, a struct local in a loop' },
  vec_string_field_borrowed: { n: 500, blocks: 2, bytes: 2072, answer: (k) => `acc ${200 * k + 200}`, note: 'declared leak and element-ownership control: the field is pushed with strings the block did not build, so the walk refuses that field and only its header and buffer leak',
    why: 'moving this to zero frees strings an outer Vec owns: a double free of another owner\'s memory, corruption rather than a fix' },
};

test('scope-exit shapes: what each costs per iteration, at a size the counter can hold', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the scope-exit shapes and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c): this test must not be skipped silently');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const run = (name, k) => {
    const out = join(tempDir(), 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `${name} at n=${k} exited ${r.status} - a free of a block the tail points into shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+) allocs=(\d+)/.exec(r.stderr);
    assert.ok(m, `${name} at n=${k}: no counter line: ${r.stderr}`);
    // THE NUMBER'S HEALTH, on a counter that has no table to fill. This assertion used to read "the
    // counter did not saturate", and a counter with no capacity can never saturate, so kept as it was
    // it would have been a green that cannot fail. What can still go wrong is the shape allocating
    // nothing at all - a vanished allocation reports the same flat pair a clean shape does - so the
    // row now asserts that the counter saw allocation calls, which is strictly stronger.
    assert.ok(Number(m[3]) > 0, `${name} at n=${k}: the counter saw no allocation call at all, so this row would be a verdict on nothing: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  // The count and the reasons the header talks about, derived from ROWS instead of restated in a
  // comment. A row that goes to zero has to lose its `why` in the same commit, and the number of rows
  // above zero is pinned here so the prose cannot quietly stop matching the table.
  const above = Object.entries(ROWS).filter(([, w]) => w.blocks > 0 || w.bytes > 0);
  assert.equal(above.length, 3, `rows still above zero: ${above.map(([n]) => n).join(', ')} - if this changed, the header's count changed too`);
  for (const [name, w] of above) {
    assert.ok(typeof w.why === 'string' && w.why.length > 40, `${name} is above zero and does not say what moving it would mean`);
  }
  for (const [name, w] of Object.entries(ROWS)) {
    if (!(w.blocks > 0 || w.bytes > 0)) assert.equal(w.why, undefined, `${name} is at zero and still carries a reason for being above it`);
  }
  for (const [name, want] of Object.entries(ROWS)) {
    const a = run(name, want.n), z = run(name, want.n * 2);
    assert.equal(a.out, want.answer(want.n), `${name}: the program's own answer at n=${want.n}: ${a.out}`);
    assert.equal(z.out, want.answer(want.n * 2), `${name}: the program's own answer at n=${want.n * 2}: ${z.out}`);
    assert.equal(((z.blocks - a.blocks) / want.n).toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${((z.blocks - a.blocks) / want.n)} want ${want.blocks} (${want.note})`);
    assert.equal(((z.bytes - a.bytes) / want.n).toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${((z.bytes - a.bytes) / want.n)} want ${want.bytes} (${want.note})`);
  }
});

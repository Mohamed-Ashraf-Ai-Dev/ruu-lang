// A shape's allocation count must not depend on code that is not the shape.
//
// Every other leak fixture in this suite measures one shape in a program of its own, and that
// instrument cannot see a defect where the number depends on an unrelated neighbour in the same
// function. This test measures the same shape twice, from one fixture, with the only difference a
// second branch that builds and compares another string:
//
//   alone          1.00 block  / 11.0 B per call   (n=2000 against 4000, exact counter, llvm)
//   with-neighbour 1.00 block  / 11.0 B per call   a neighbour that falls through changes nothing
//   early-return   2.00 blocks / 19.0 B per call   the same neighbour, returning instead
//
// The extra block and 8 bytes belong to the RETURN PATH and not to the neighbour: the first version of
// this fixture had a neighbour whose comparison could never pass, so it returned every iteration and
// read a block more, and fixing the comparison took it back. The control mode is why the test can say
// which of the two it is instead of recording whichever was in the program first. The bytes
// are the average payload of `to_string(i) + "-owned"`, so they move with the range of i - the same
// two shapes read 13.0 and 21.0 at n=100000 against 200000, which is the size tools/leak/shapes.mjs
// gates at. Blocks are the assertion here; bytes are asserted only to be larger with the return edge.
//
// EVERY ROW LOST ONE BLOCK AND EIGHT BYTES ON 25 DEC, at 38aa0e78, and the assertions below moved with
// them. The caller cloned the struct block the callee had already built - 8.00 B - because the
// freshness proof refused the block and the fields together. The block it built is now the caller's,
// so the count fell by one a call and the allocation count with it. What is left is the string field
// the struct holds, which is a different defect and still open.
//
// THE BREAK AND CONTINUE EDGES MOVED ON 24 DEC, at cca0c895, and the assertions below moved with them.
// They read 3.00 / 27 B a call while FREE_DENY held Break and Continue, so a local whose block merely
// CONTAINED a break was refused its block-end free. A break carries nothing, and the free is emitted at
// the break's own site as well (emitExitFrees), so the refusal was one block an iteration for nothing.
// They now read what the loop-exit control reads, which is a stronger property than the old one: the
// assertions below say EQUAL to the control, not merely smaller than the return edge.
//
// The fixture prints `done <mode> <n> bad <bad>` and this test asserts it, because the leak tool
// decides a shape ran from that line: a program that stops short of it is refused rather than read
// as a clean row, and a test that only read the counter would pass on a fixture that never ran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-interaction-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function counter() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(mode, iterations, so) {
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/ownership_interaction.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${mode}: build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [mode, String(iterations)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${mode} at ${iterations} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${mode}: no counter line: ${r.stderr}`);
  const done = new RegExp(`^done ${mode} ${iterations} bad (\\d+)$`, 'm').exec(r.stdout);
  assert.ok(done, `${mode}: the fixture did not reach its done line, so it tested nothing: ${JSON.stringify(r.stdout)}`);
  // `bad` is the mode's own answer, not a pass mark: `early-return` leaves the function before the tail
  // by construction, so the caller counts every iteration as bad. The two other modes must count none,
  // because a mode that reported bad work would be measuring its own failure instead of the leak.
  return { blocks: Number(m[1]), bytes: Number(m[2]), bad: Number(done[1]) };
}

const perIteration = (mode, so) => {
  const a = run(mode, 2000, so), b = run(mode, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, bad: b.bad / 4000 };
};

test('a return edge, not a neighbour, changes the shape\'s block count by one', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the interaction between a shape and its neighbours, and it must not be skipped silently');
  const so = counter();
  const alone = perIteration('alone', so);
  const neighbour = perIteration('with-neighbour', so);
  const early = perIteration('early-return', so);
  assert.equal(alone.blocks, 1, `the shape alone reads ${alone.blocks} blocks a call, not the 1.00 the table declares since 38aa0e78`);
  assert.equal(neighbour.blocks, 1, `the same shape with a neighbour that falls through reads ${neighbour.blocks} blocks a call: a neighbour by itself must not move the number, and if it starts to, the third row's cause is not the return path`);
  assert.equal(early.blocks, 2, `the same neighbour returning instead reads ${early.blocks} blocks a call, not the 2.00 the table declares since 38aa0e78`);
  assert.equal(early.blocks - alone.blocks, 1, 'the interaction is exactly one block per call, and it is the return edge; if that stops being true, the three rows in tools/leak/shapes.mjs have moved and this sentence has to move with them');
  assert.equal(alone.bad, 0, 'the shape alone answers every iteration');
  assert.equal(neighbour.bad, 0, 'the neighbour that falls through answers every iteration');
  assert.equal(early.bad, 1, 'the early-return mode leaves the function before the tail on every iteration: one bad answer per call, which is the mode');
  // THE OTHER THREE EDGES, one reading each. A loop that ends by its condition is the control: it must
  // read what the shape reads with no loop at all, so the two rows that do move are the edges and not
  // the presence of a loop.
  const brk = perIteration('break-edge', so);
  const cont = perIteration('continue-edge', so);
  const exit = perIteration('loop-exit', so);
  assert.equal(brk.blocks, 1, `the break edge reads ${brk.blocks} blocks a call, not the 1.00 the table declares: a break carries nothing out of the block, so it must not cost the block-end free (cca0c895) and must not cost a struct clone either (38aa0e78)`);
  assert.equal(cont.blocks, 1, `the continue edge reads ${cont.blocks} blocks a call, not the 1.00 the table declares`);
  assert.equal(exit.blocks, 1, `the loop exit reads ${exit.blocks} blocks a call: a loop that ends by its condition must not move the number, and if it starts to, the two rows above are not measuring an edge`);
  // THE PROPERTY IS EQUALITY WITH THE CONTROL, which is falsifiable in both directions: a break that
  // costs a block again, and a loop exit that starts to. The old assertion here was `brk.bytes >
  // early.bytes` - the two loop edges were the 34 B class and the return edge the 29 B one - and it was
  // true only while the free was refused.
  assert.equal(brk.bytes, exit.bytes, `the break edge reads ${brk.bytes} B a call against the loop exit's ${exit.bytes}: a break must cost exactly what a loop that ends by its own condition costs`);
  assert.equal(cont.bytes, exit.bytes, `the continue edge reads ${cont.bytes} B a call against the loop exit's ${exit.bytes}: a continue must cost exactly what a loop that ends by its own condition costs`);
  // ONE LAYER OUT: a match arm that returns, a return inside a nested block, and `?` with its control.
  const mr = perIteration('match-return', so);
  const nr = perIteration('nested-return', so);
  const q = perIteration('question', so);
  const qc = perIteration('question-control', so);
  assert.equal(mr.blocks, 1.5, `the match with a returning arm reads ${mr.blocks} blocks a call, not the 1.50 the table declares since 38aa0e78`);
  // THE MATCH CONTROL. The first reading of this row said the returning arm cost half a block, and this
  // control falsified it: the same match with no arm returning reads the same 2.50, so the figure is the
  // match's and the arm contributes nothing. A row without this one would have recorded the wrong cause.
  const mf = perIteration('match-fallthrough', so);
  assert.equal(mf.blocks, mr.blocks, `a match with no returning arm reads ${mf.blocks} against the returning one's ${mr.blocks}: if these ever differ, the returning arm DOES cost something and the row comments have to be rewritten`);
  assert.equal(nr.blocks, 1, `a return from inside a nested block reads ${nr.blocks} blocks a call: it must match the shape with no edge, because the edge that costs is the function-level return`);
  // THE ? FORM AGAINST ITS CONTROL, IN TWO PARTS, because one part can be satisfied by the wrong fix.
  // This was a strict inequality and it was true while the control leaked the Result it only
  // inspected: the ? form read 4 blocks and the hand-unwrapped control read 5. 88036257 ("a
  // constructed Result is this expression's block, so it is freed instead of stranded") fixed
  // exactly that, and the control now reads 4 as well - so `<` would fail on a control that got
  // BETTER. `<=` alone would then also be satisfied by a ? form that got WORSE, which is the check
  // that cannot fail. So the property is stated twice: the ? edge is never charged more than the
  // hand-unwrapped form, and neither of them may rise above the 4 blocks the fix achieved.
  assert.ok(q.blocks <= qc.blocks, `the ? form reads ${q.blocks} blocks against its hand-unwrapped control's ${qc.blocks}: the ? edge must never be charged more than writing the unwrap by hand`);
  assert.ok(q.blocks <= 3 && qc.blocks <= 3, `the ? form reads ${q.blocks} blocks and its hand-unwrapped control ${qc.blocks}: both were 4 once 88036257 stopped the control leaking the Result it only inspects, and 3 since 38aa0e78 took the struct clone off both, so a change that raises either one is a regression this row exists to catch`);
  // THE NEGATIVES, which are what bound the defect: a conditional, a loop that ends on its own, a nested
  // block and a nested return all cost nothing, and the closure and nested-break edges cost what the
  // break edge costs.
  const ie = perIteration('if-else', so);
  const nby = perIteration('nested-block-yield', so);
  const cr = perIteration('closure-return', so);
  const lbn = perIteration('loop-break-nested', so);
  assert.equal(ie.blocks, 1, `a plain if/else reads ${ie.blocks} blocks a call: a conditional is not an edge`);
  assert.equal(nby.blocks, 1, `a nested block that yields reads ${nby.blocks} blocks a call, the same as the nested one that returns`);
  assert.equal(cr.blocks, 1, `a return from inside a closure reads ${cr.blocks} blocks a call, not the 1.00 the table declares since 736b506c, where a copied closure value became an alias of its environment rather than a second owner`);
  assert.equal(lbn.blocks, 1, `a break out of a loop inside a nested block reads ${lbn.blocks} blocks a call, the same as the break edge at the function's own level: nesting does not change the class`);
  assert.equal(lbn.bytes, exit.bytes, `the nested break reads ${lbn.bytes} B a call against the loop exit's ${exit.bytes}: a break inside a nested block must cost what a loop that ends by its own condition costs`);
  // THE CLOSURE WAS THE LAST CONSTRUCT IN THE 34 B CLASS, AND 736b506c TOOK IT OUT. Until then this
  // assertion was a separation - the closure return read 2.00 blocks / 26.0 B while the nested break
  // read 1.00 / 13.0 - and the property now is the opposite one: a return from inside a closure costs
  // what the shape with no edge at all costs. Equality is the falsifiable form in both directions: a
  // closure that is charged again fails it, and so does a plain shape that starts to cost more while
  // the closure is called fixed.
  assert.equal(cr.bytes, alone.bytes, `the closure return reads ${cr.bytes} B a call against the shape with no edge at ${alone.bytes}: since 736b506c a return from inside a closure costs what no edge costs, and a movement in either one has to be explained here`);
  assert.ok(early.bytes > alone.bytes, `the early return reads ${early.bytes} B a call against ${alone.bytes}: the extra block is not being counted in bytes`);
});

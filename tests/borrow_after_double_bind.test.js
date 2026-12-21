// THE ORDER OF TWO RULES IN THE ARGUMENT PATH, pinned as a shape rather than as a behaviour.
//
// A by-value string or bytes argument the callee only borrows is passed, not copied - that is the
// borrow rule. A binding passed twice to one callee is copied for both occurrences - that is the
// double-binding rule, and it exists because the last read of a binding is marked owned and moves
// its block into the callee while the binding's own scope-end free still fires.
//
// The two rules meet in one place, and the ORDER between them is the whole safety argument: the
// double-binding rule runs first and clears `aliased`, so `borrowedBlock` is false for a binding
// passed twice and it is copied, never borrowed.
//
// WHY THIS IS A SHAPE TEST AND NOT A BEHAVIOUR TEST, measured rather than assumed: a fixture that
// passes one string binding twice to a borrowing callee (`fn two(a: string, b: string) -> int64`,
// `two(s, s)`, 2000 iterations) prints the same answer, exits 0 under MALLOC_CHECK_=3 and
// MALLOC_PERTURB_=165, and reports the same `LIVE count=1 bytes=4096` at exit with the order as it
// is AND with the borrow rule forced to win. The inversion is not observable in output, in a crash
// or in a live-block count, so a behavioural test for it would be a test that cannot fail - which
// is the defect this repository has spent a week removing. What can fail is the shape: if the
// borrow computation moves above the double-binding guard, or if `v.aliased` is dropped from it, an
// owned read becomes borrowable and the guard is gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');

const DOUBLE_BIND = 'e.args.some((o, j) => j !== i && mentionsName(argName, o))';
const BORROW = 'const borrowedBlock =';

test('the double-binding guard runs before the borrow rule in the argument path', () => {
  const atDouble = src.indexOf(DOUBLE_BIND);
  const atBorrow = src.indexOf(BORROW);
  assert.ok(atDouble > 0, 'the double-binding guard is gone from compiler/backend/llvm.js');
  assert.ok(atBorrow > 0, 'the borrow rule is gone from compiler/backend/llvm.js');
  assert.ok(
    atDouble < atBorrow,
    'the borrow rule is computed before the double-binding guard: a binding passed twice would be '
    + 'borrowed instead of copied, and the guard would no longer run first',
  );
});

test('the borrow rule cannot fire for an owned read, which is what makes the order safe', () => {
  const atBorrow = src.indexOf(BORROW);
  const line = src.slice(atBorrow, src.indexOf(';', atBorrow));
  assert.match(
    line,
    /!!v\.aliased/,
    'the borrow rule no longer requires `v.aliased`: an owned read can now be borrowed, so the '
    + 'double-binding guard cannot protect it by clearing `aliased`',
  );
});

test('the double-binding guard clears `aliased` by rebuilding the value', () => {
  const atDouble = src.indexOf(DOUBLE_BIND);
  const block = src.slice(atDouble, atDouble + 240);
  assert.match(
    block,
    /v = new V\(v\.lty, v\.text, v\.ruuTy, v\.ty\)/,
    'the double-binding guard no longer rebuilds the value, so it cannot clear `aliased` and the '
    + 'borrow rule would fire on a binding passed twice',
  );
});

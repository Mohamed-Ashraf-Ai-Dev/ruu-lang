// A BORROW OF THIS FRAME STORED THROUGH A REFERENCE PARAMETER: accepted today, segfault on llvm.
//
// todo-01M9G1PXJGXNHXF8EMB86DSN7J. On 720d8317 the program below is ACCEPTED - `ruu check` exits
// 0 - the interpreter prints "read back 7 4.0", and the llvm build dies reading the reference
// back:
//
//   node bin/ruu.js build P.ruu --backend=llvm --module-root=compiler/stdruu --out=/tmp/sg
//     wrote /tmp/sg/program
//   /tmp/sg/program
//     Segmentation fault (exit 139)
//   node bin/ruu.js run P.ruu
//     read back 7 4.0 (exit 0)
//
// The cause is one line of the program: `keep` takes `p` BY VALUE, so `p` lives in keep's frame,
// and it pushes `&p` into a Vec the CALLER owns. The Vec outlives the frame, so the caller reads a
// reference into dead memory. Two backends, two answers, for an accepted program.
//
// The answer is to refuse it where the borrow is stored, not to make llvm copy: a copy would make
// the backends agree by taking the caller's reference away from it. That rule is written and
// proved on fix/borrow-into-ref-param (9647944b, the same change as PR #105 at 92e7aad0); its
// tests/borrow_into_ref_param.test.js asserts the refusal across ten fixtures, and its own
// controls keep the legal shapes compiling.
//
// SO THIS FILE HAS TWO HALVES AND BOTH ARE DELIBERATE.
//   1. An ACTIVE test that pins TODAY'S WRONG ANSWER - the compiler accepts this program. It is
//      green now and it reds the moment the rule lands, which is the point: a hole that closes
//      silently is a hole whose fixture nobody updated.
//   2. A SKIPPED test that states the TARGET - the refusal, with the place named. The commit that
//      lands the rule deletes half 1 and unskips half 2, in the same commit.
// Leaving either half behind on its own is how a known-red becomes permanent, so the skip reason
// names the branch that closes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// The four lines that matter are `struct P`, `fn keep`, `keep(x, &mut v)` and `let r = v[0]`. The
// struct carries an array so that reading `r.xs[3]` touches the dead frame instead of a register,
// which is what makes the llvm build die rather than print a stale number.
const PROGRAM = `struct P { n: int64, xs: [float64; 8] }
fn keep(p: P, out: &mut Vec<&P>) { out.push(&p); }
fn main() -> Result<()> {
  var v: Vec<&P> = Vec::new();
  let x = P { n: 7, xs: [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0] };
  keep(x, &mut v);
  let r = v[0];
  print("read back {r.n} {r.xs[3]}");
  return core::ok(());
}
`;

const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function programFile() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-borrow-ref-param-'));
  dirs.push(d);
  const file = join(d, 'P.ruu');
  writeFileSync(file, PROGRAM);
  return file;
}

function check(file) {
  return spawnSync(process.execPath, ['bin/ruu.js', 'check', file], { cwd: root, encoding: 'utf8' });
}

// HALF 1 - the current answer, pinned. This reds when the rule lands, on purpose.
test('today the compiler ACCEPTS a borrow of this frame stored through a reference parameter', () => {
  const r = check(programFile());
  assert.equal(r.status, 0,
    'the hole is closed: the rule has landed, so delete this test and unskip the refusal below in the same commit\n' + r.stderr);
});

// HALF 2 - the target. Skipped until the rule lands.
test('a borrow of this frame is not stored through a reference parameter', {
  skip: 'known red: accepted today and segfaults on llvm (exit 139); the rule is on fix/borrow-into-ref-param 9647944b / PR #105 - unskip with that commit',
}, () => {
  const r = check(programFile());
  assert.notEqual(r.status, 0, 'the program must be refused: it leaves the caller a reference into a dead frame');
  assert.match(r.stderr, /error\[E0703\]/, 'the refusal must carry a code a program can be searched by');
  assert.ok(r.stderr.includes("cannot store a borrow of 'p' through 'out'"),
    `the refusal must name the value and the place it was stored through:\n${r.stderr}`);
});

// The accounting for the eight node kinds the origins visitor once skipped, pinned where it can be
// asserted. Each of these four tests is one reason a kind cannot carry a borrow into the borrow
// checker, and the two probes at the end record where a borrow is lost today rather than claiming a
// guarantee the checker does not keep.
//
// Block is the kind proven load-bearing by a control (tests/ownership_origin_positions.test.js goes
// red when its case is emptied). Closure is empty by design (tests/closure_capture_shared_cell.test.js
// and the comment at its case in compiler/semantic/ownership.js). Assign and Range cannot carry a
// borrow at all. The four below are the rest of the eight.
//
// The last two tests are expected to FLIP when the reference-copy item lands: they assert today's
// behaviour, which is the gap that item exists to close. If one of them goes red for that reason, the
// fix arrived and the assertion should become the refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function check(source) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-origin-acct-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, source);
  const r = spawnSync(process.execPath, [ruu, 'check', file], { encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr ?? '' };
}

// Await: the async gate refuses a reference parameter before the await is ever reached, so a
// reference cannot cross an await and the Await case can never be the only thing carrying a borrow.
test('the async gate refuses a reference parameter, so await cannot carry a borrow', () => {
  const r = check(`struct W { n: int64 }
async fn g(w: &W) -> int64 { return w.n; }
fn main() { print("x"); }
`);
  assert.equal(r.status, 1, 'the async gate must refuse a reference parameter');
  assert.match(r.stderr, /main\.ruu:2:1: error\[E0800\]: async gate requires int64 parameters\/results, unit main and no contracts/);
});

// Old: old() is valid only inside an ensure clause, and it stands for a value at entry, so a borrow
// written in a clause has no region after the clause to conflict with.
test('old() outside an ensure clause is refused, so a contract borrow has no region after it', () => {
  const r = check(`fn main() {
  var n: int64 = 1;
  print(to_string(old(n)));
}
`);
  assert.equal(r.status, 1, 'old() outside a contract must be refused');
  assert.match(r.stderr, /main\.ruu:3:19: error\[E0305\]: old\(\) can only be used inside an 'ensure' clause/);
});

// OptionalField / OptRecv: the borrow is lost at the optional coercion on the let, before the ?. is
// reached, so the borrow check never fires. This test pins where the program stops today.
test('an optional coercion drops the borrow before the optional field is read', () => {
  const r = check(`struct W { n: int64 }
struct H { r: &W }
fn touch(w: &mut W) { w.n = w.n + 1; }
fn main() {
  var w = W { n: 0 };
  let o: ?H = H { r: &w };
  let r = o?.r;
  touch(&mut w);
  print("{r?.n}");
}
`);
  assert.equal(r.status, 1, 'this program stops at the type error today');
  assert.doesNotMatch(r.stderr, /E0702/, 'the borrow check does not fire through the coercion');
  assert.match(r.stderr, /main\.ruu:9:12: error\[E0208\]: &W has no field 'n'/);
});

// The reference-copy gap, both halves in one place: the direct borrow is refused, and the same
// borrow copied into one more binding is not. The second assertion is the gap, not the guarantee.
test('a reference copied into a new binding keeps the borrow, so the mutable borrow is refused', () => {
  const refused = check(`struct W { n: int64 }
fn touch(w: &mut W) { w.n = w.n + 1; }
fn main() {
  var w = W { n: 0 };
  let r = &w;
  touch(&mut w);
  print("{r.n}");
}
`);
  assert.equal(refused.status, 1, 'the direct borrow must be refused');
  assert.match(refused.stderr, /main\.ruu:6:9: error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);

  const copied = check(`struct W { n: int64 }
fn touch(w: &mut W) { w.n = w.n + 1; }
fn main() {
  var w = W { n: 0 };
  let b = &w;
  let r = b;
  touch(&mut w);
  print("{r.n}");
}
`);
  // This case asserted the opposite until the copy item landed (todo-01M9AMN1T247W3RZ6801H9MGED, commit
  // a24b0ec): a copy used to drop the origin and let the mutable borrow through. It is refused now,
  // with the same diagnostic as the direct case, one line later because the copy is on line 6.
  assert.equal(copied.status, 1, 'the copy keeps the borrow, so the mutable borrow must be refused');
  assert.match(copied.stderr, /main\.ruu:7:9: error\[E0702\]: cannot borrow 'w' mutably while it is already borrowed shared/);
});

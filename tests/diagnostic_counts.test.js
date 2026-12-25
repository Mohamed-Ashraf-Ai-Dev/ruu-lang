import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

// WHY COUNTS AND NOT MESSAGES. Every other row in this tree asserts a message or a position, and a
// duplicate diagnostic passes any of those as long as one of the two matches the pattern. Two
// defects lived in the tree for exactly that reason: one copy of a secret printed two E0312, and one
// string conversion of a trait object printed three diagnostics - the sentence the test looked for
// was there both times, so the rows stayed green while the output told a person their program had
// two or three problems where it had one. A count is the assertion that goes red when the second
// sentence appears. It is the same shape as a floor with no ceiling: a number that any larger number
// satisfies is not a check.
//
// Each row here is a count, and the last row is the ceiling in the other direction - the fix must not
// silence a real second defect, so a program with two different defects must still report two.
const errors = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

const DYN = `struct Holder { s: dyn Shape }
trait Shape { fn area() -> float64; }
struct Sq { w: float64 }
impl Shape for Sq { fn area() -> float64 { return 1.0; } }
`;

test('one copy of a secret is one diagnostic', () => {
  assert.deepEqual(errors('fn leak(s: &secret) { let c = *s; }'), ['E0312']);
  assert.deepEqual(errors('fn f(s: &secret, b: bool) { if b { let c = *s; } }'), ['E0312']);
});

test('one copy through a match binding is one diagnostic', () => {
  // The rename case the shield commit added, counted rather than matched: the node-level report and
  // the leaves loop must not both speak about the same binding.
  assert.deepEqual(errors('fn main() { shield let k = crypto::random_secret(8); let m = match k { x => x }; }'), ['E0312']);
});

test('one string conversion of an opaque value is one diagnostic', () => {
  // Three sentences used to come out of this line: the trait object, a secret it cannot see, and a
  // borrowed Vec it cannot see.
  assert.deepEqual(errors(DYN + 'fn main() { let h = Holder { s: Sq { w: 2.0 } }; print("{h}"); }'), ['E0303']);
});

test('one string conversion of a secret is one diagnostic', () => {
  assert.deepEqual(errors('fn main() { let k = crypto::random_secret(8); print("{k}"); }'), ['E0303']);
});

test('one equality on a trait object is one diagnostic', () => {
  assert.deepEqual(errors(DYN + 'fn main() { let a = Holder { s: Sq { w: 2.0 } }; let b = Holder { s: Sq { w: 3.0 } }; print(to_string(a == b)); }'), ['E0301']);
});

test('the count is a ceiling as well as a floor: two different defects are two diagnostics', () => {
  // If a fix silences the duplicate by silencing the rule, this row is what notices.
  assert.deepEqual(errors('fn main() { let k = crypto::random_secret(8); print("{k}"); let z = 1 + true; }'), ['E0303', 'E0201']);
});

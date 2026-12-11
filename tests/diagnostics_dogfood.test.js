import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

// Messages that a first-time user reads: each has to say what to do next.
const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');

test('a string literal may span source lines', () => {
  assert.deepEqual(checkSource('fn main() {\n let s = "a\nb";\n}\n').diagnostics.filter(d => d.severity === 'error'), []);
});
test('a function whose last statement is an if without else says the end is reachable', () => {
  const d = errs('fn f(n: int32) -> int32 { if n > 0 { return 1; } } fn main() { print(to_string(f(1))); }');
  assert.deepEqual(d.map((x) => x.code), ['E0204']);
  assert.match(d[0].message, /can reach its end without returning int32/);
});
test('an unknown std name suggests the near ones', () => {
  const d = errs('fn main() { print(string::upper("a")); }');
  assert.match(d[0].message, /unknown name 'string::upper'; did you mean 'string::to_upper'/);
  const none = errs('fn main() { print(math::zzzzzz(1)); }');
  assert.equal(none[0].message, "unknown name 'math::zzzzzz'");
});
// Exact messages, not phrases: when the checker's wording changes, this is the one place it
// lands, and a loose phrase matcher is how the len() hint went stale without anything going red.
test("'?' on an optional inside a function that is not optional says what to type", () => {
  const d = errs('fn f() -> Result<()> { let x: ?int32 = none; let y = x?; return Result::Ok(()); } fn main() { }');
  assert.equal(d[0].code, 'E0501');
  assert.match(d[0].message, /use '\?\? <fallback>' or a 'match'/);
});

test('a method call on a string points at the library function', () => {
  assert.equal(errs('fn main() { let s = "abc"; print(to_string(s.len())); }')[0].message,
    "type 'string' has no method 'len'; use len(s) for bytes or string::char_len(s) for characters");
  assert.equal(errs('fn main() { let s = "a b"; print(to_string(s.split(" "))); }')[0].message,
    "type 'string' has no method 'split'; strings use the library function string::split(s, ...)");
});

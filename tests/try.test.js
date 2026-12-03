import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

const HALF = `
  fn half(x: int32) -> ?int32 {
    if x % 2 != 0 { return none; }
    return x / 2;
  }
`;

test('? unwraps an optional and returns none from the function', () => {
  const src = HALF + `
    fn quarter(x: int32) -> ?int32 {
      let h = half(x)?;
      let q = half(h)?;
      return q;
    }
  ` + main(`
    print(to_string(quarter(16) ?? -1));
    print(to_string(quarter(4) ?? -1));
    print(to_string(quarter(2) ?? -1));
    print(to_string(quarter(1) ?? -1));
  `);
  assert.deepEqual(run(src), ['4', '1', '-1', '-1']);
});

test('? chains with ?? at the call site', () => {
  const src = HALF + `
    fn value(x: int32) -> ?int32 { return half(half(x)?)?; }
  ` + main(`
    print(to_string(value(40) ?? 0));
    print(to_string(value(3) ?? 7));
  `);
  assert.deepEqual(run(src), ['10', '7']);
});

test('? works on Vec::get like on any other optional', () => {
  const src = `
    fn third(v: &Vec<int32>) -> ?int32 { return v.get(2); }
    fn sum_first_two(v: &Vec<int32>) -> ?int32 { return v.get(0)? + v.get(1)?; }
  ` + main(`
    var v: Vec<int32> = Vec::new();
    v.push(4); v.push(5); v.push(6);
    print(to_string(third(&v) ?? 0));
    print(to_string(sum_first_two(&v) ?? 0));
    var empty: Vec<int32> = Vec::new();
    print(to_string(third(&empty) ?? 77));
  `);
  assert.deepEqual(run(src), ['6', '9', '77']);
});

test('? on a value that is not an optional is rejected', () => {
  assert.deepEqual(codes('fn f(x: int32) -> ?int32 { return x?; }'), ['E0500']);
});

test('? in a function that cannot return none is rejected', () => {
  assert.deepEqual(codes(HALF + 'fn f(x: int32) -> int32 { return half(x)?; }'), ['E0501']);
  assert.deepEqual(codes(HALF + main('let a = half(4)?;')), ['E0501']);
});

test('? only returns none, so the enclosing optional may have a different payload', () => {
  const src = HALF + 'fn f(x: int32) -> ?string { let a = half(x)?; return "s"; }';
  assert.deepEqual(codes(src), []);
});

test('? inside a closure returns from the closure only', () => {
  const src = HALF + main(`
    let f = |x: int32| -> ?int32 { let a = half(x)?; return a + 1; };
    print(to_string(f(10) ?? 0));
    print(to_string(f(5) ?? 0));
    print("still here");
  `);
  assert.deepEqual(run(src), ['6', '0', 'still here']);
});

test('? and ?. together reach through nested optionals', () => {
  const src = `
    struct P { x: int32 }
    fn get() -> ?P { return P { x: 3 }; }
    fn none_p() -> ?P { return none; }
  ` + main(`
    let a = get()?.x ?? 0;
    let b = none_p()?.x ?? 9;
    print(to_string(a));
    print(to_string(b));
  `);
  assert.deepEqual(run(src), ['3', '9']);
});

test('a test function using ? where it cannot return none is reported', () => {
  assert.deepEqual(codes(HALF + 'fn test_x() { let a = half(4)?; }'), ['E0501']);
});

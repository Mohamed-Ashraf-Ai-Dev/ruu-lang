import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, Trap } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

test('a closure is a value that can be called and passed around', () => {
  const src = `
    fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); }
    fn twice(f: fn(int32) -> int32) -> fn(int32) -> int32 { return |x: int32| f(f(x)); }
  ` + main(`
    let inc = |x: int32| x + 1;
    print(to_string(inc(1)));
    print(to_string(apply(inc, 41)));
    let inc4 = twice(twice(inc));
    print(to_string(inc4(0)));
  `);
  assert.deepEqual(run(src), ['2', '42', '4']);
});

test('captures are by reference, so a closure writes the enclosing var', () => {
  assert.deepEqual(run(main(`
    var total: int32 = 0;
    let add = |n: int32| { total += n; };
    add(5); add(7);
    print(to_string(total));
  `)), ['12']);
});

test('a closure keeps its captured variable alive after the enclosing block ends', () => {
  assert.deepEqual(run(main(`
    let make = |base: int32| { return |x: int32| x + base; };
    let add10 = make(10);
    print(to_string(add10(5)));
    let n = 0;
    let counter = || { return n; };
    print(to_string(counter()));
  `)), ['15', '0']);
});

test('captured mutable state is shared between two closures over the same var', () => {
  assert.deepEqual(run(main(`
    var n: int32 = 0;
    let inc = || { n += 1; };
    let get = || { return n; };
    inc(); inc(); inc();
    print(to_string(get()));
  `)), ['3']);
});

test('move closures capture a copy, so the original is untouched', () => {
  assert.deepEqual(run(main(`
    var n: int32 = 1;
    let bump = move || { n += 10; return n; };
    print(to_string(bump()));
    print(to_string(n));
    print(to_string(bump()));
  `)), ['11', '1', '21']);
});

test('closures capture structs and mutate fields through the shared binding', () => {
  assert.deepEqual(run(`
    struct P { x: int32 }
  ` + main(`
    var p = P { x: 1 };
    let bump = || { p.x += 5; };
    bump();
    print(to_string(p.x));
  `)), ['6']);
});

test('a closure body can hold loops, match and early returns', () => {
  assert.deepEqual(run(`
    enum E { A, B(int32) }
  ` + main(`
    let f = |e: E| -> int32 {
      match e { E::A => { return 0; }, E::B(n) => { if n > 5 { return 99; } return n; } }
    };
    print(to_string(f(E::A)));
    print(to_string(f(E::B(3))));
    print(to_string(f(E::B(30))));
    let sum = |k: int32| { var r = 0; for i in 1..=k { r += i; } return r; };
    print(to_string(sum(4)));
  `)), ['0', '3', '99', '10']);
});

test('nested closures see each other\'s captures', () => {
  assert.deepEqual(run(main(`
    var base: int32 = 100;
    let outer = |k: int32| { return |x: int32| x + k + base; };
    print(to_string(outer(2)(3)));
  `)), ['105']);
});

test('closures work inside a Vec of function values', () => {
  assert.deepEqual(run(main(`
    var fs: Vec<fn(int32) -> int32> = Vec::new();
    fs.push(|x: int32| x * 2);
    fs.push(|x: int32| x + 100);
    let a = fs.get(0) ?? |x: int32| x;
    let b = fs.get(1) ?? |x: int32| x;
    print(to_string(a(3)));
    print(to_string(b(3)));
  `)), ['6', '103']);
});

test('a closure parameter that cannot be inferred is an error, not a guess', () => {
  assert.deepEqual(codes(main('let c = |x| x;')), ['E0410']);
});

test('assigning to a captured let is still rejected', () => {
  assert.deepEqual(codes(main('let n = 0; let f = || { n += 1; };')), ['E0300']);
});

test('a closure that returns nothing has a () return type', () => {
  const src = main('let log = |s: string| print(s); log("x");');
  assert.deepEqual(codes(src), []);
  assert.deepEqual(run(src), ['x']);
});

test('a closure passed where a different function type is expected is a type error', () => {
  const src = `fn apply(f: fn(int32) -> int32, x: int32) -> int32 { return f(x); } ` + main('print(to_string(apply(|s: string| 1, 2)));');
  assert.deepEqual(codes(src), ['E0200']);
});

test('a trap inside a closure keeps its own position', () => {
  const src = main('let f = |x: int32| { let a: int8 = x as int8; return a; }; let r = f(1000);');
  assert.throws(() => run(src), (e) => e instanceof Trap && e.kind === 'overflow' && e.line === 1);
});

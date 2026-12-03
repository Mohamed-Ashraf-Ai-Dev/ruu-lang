import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, Trap, CheckFailed } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

test('generic functions: inference, explicit arguments, one instance per type list', () => {
  const src = `fn id<T>(x: T) -> T { return x; }
    fn show<T>(x: T) -> string { return to_string(x); }` + main(`
    print(show(id(5)));
    print(show(id("hi")));
    print(show(id::<int64>(7)));
    let a: uint8 = 200;
    print(show(a));`);
  assert.deepEqual(run(src), ['5', 'hi', '7', '200']);
  const r = checkSource(src);
  assert.deepEqual([...r.env.fns.keys()].filter((k) => k.startsWith('id<')).sort(), ['id<int32>', 'id<int64>', 'id<string>']);
});

test('arguments sharing a type parameter must agree; literals follow the other argument', () => {
  const same = 'fn same<T>(a: T, b: T) -> T { return a; } ';
  assert.deepEqual(codes(same + main('let x = same(1, 2);')), []);
  assert.deepEqual(codes(same + main('let x = same(1, "x");')), ['E0200']);
  assert.deepEqual(codes(same + main('let a: int64 = 5; let x: int64 = same(a, 7);')), []);
  assert.deepEqual(codes(same + main('let a: int8 = 5; let x = same(a, 300);')), ['E0210']);
});

test('type parameters that cannot be inferred are reported, but the expected type can supply them', () => {
  const f = 'fn nothing<T>() -> ?T { return none; } ';
  assert.deepEqual(codes(f + main('nothing();')), ['E0231']);
  assert.deepEqual(codes(f + main('let x: ?int32 = nothing();')), []);
  assert.deepEqual(codes(f + main('let x = nothing::<int32>();')), []);
  assert.deepEqual(codes(f + main('let x = nothing::<int32, int32>();')), ['E0232']);
});

test('the body is checked per instance, so unsupported operations surface at the call', () => {
  const add = 'fn add<T>(a: T, b: T) -> T { return a + b; } ';
  assert.deepEqual(run(add + main('print(to_string(add(2, 3))); print(add("a", "b")); print(to_string(add(1.5, 2.0)));')), ['5', 'ab', '3.5']);
  assert.deepEqual(codes(add + main('let x = add(true, false);')), ['E0201']);
});

test('generic structs: literals, annotations, nested instances, mismatches', () => {
  const p = 'struct Pair<A, B> { a: A, b: B } ';
  assert.deepEqual(run(p + main(`
    let x = Pair { a: 1, b: "one" };
    let y: Pair<int32, string> = Pair { a: 2, b: "two" };
    let z = Pair { a: x, b: 3.5 };
    print(to_string(x.a)); print(y.b); print(z.a.b); print(to_string(x));
  `)), ['1', 'two', 'one', 'Pair<int32,string> { a: 1, b: one }']);
  assert.deepEqual(codes(p + main('let x: Pair<int32, int32> = Pair { a: 1, b: "s" };')), ['E0200']);
  assert.deepEqual(codes(p + main('let x: Pair<int32, int32> = Pair { a: 1 };')), ['E0215']);
  assert.deepEqual(codes(p + main('let x = Pair { a: 1 };')), ['E0231']);
  assert.deepEqual(codes(p + main('let x = Pair { a: 1, b: 2, c: 3 };')), ['E0208']);
  assert.deepEqual(codes(p + main('let x: Pair<int32> = Pair { a: 1, b: 2 };')), ['E0232']);
  assert.deepEqual(codes(p + main('let x = Pair::<int8, int8> { a: 1, b: 300 };')), ['E0210']);
  assert.deepEqual(codes(p + 'fn f(p: Pair) {}'), ['E0232']);
});

test('generic structs: expected type fixes literals', () => {
  assert.deepEqual(codes('struct Box<T> { v: T } ' + main('let b: Box<uint8> = Box { v: 250 };')), []);
  assert.deepEqual(codes('struct Box<T> { v: T } ' + main('let b: Box<uint8> = Box { v: 256 };')), ['E0210']);
});

test('generic enums: variants, expected types, exhaustive match', () => {
  const o = 'enum Opt<T> { Some(T), Nothing } ';
  assert.deepEqual(run(o + main(`
    let a = Opt::Some(5);
    let b: Opt<string> = Opt::Nothing;
    let c: Opt<int64> = Opt::Some(9);
    for x in [1, 2] {
      let t: Opt<int32> = if x == 1 { Opt::Some(x) } else { Opt::Nothing };
      match t { Opt::Some(v) => print(to_string(v)), Opt::Nothing => print("none") }
    }
    match b { Opt::Some(s) => print(s), Opt::Nothing => print("empty") }
    print(to_string(c));
  `)), ['1', 'none', 'empty', 'Opt<int64>::Some(9)']);
  assert.deepEqual(codes(o + main('let x = Opt::Nothing;')), ['E0231']);
  assert.deepEqual(codes(o + main('let x = Opt::Some(1, 2);')), ['E0216']);
  assert.deepEqual(codes(o + main('let x: Opt<string> = Opt::Some(1);')), ['E0200']);
  assert.deepEqual(codes(o + main('let x: Opt<int32> = Opt::Some(1); let r = match x { Opt::Some(v) => 1, };')), ['E0213']);
  assert.deepEqual(codes(o + main('let x = Opt::Missing;')), ['E0100']);
});

test('generic impls: methods and associated functions per instance', () => {
  const src = `
    struct Pair<A, B> { a: A, b: B }
    impl<A, B> Pair<A, B> {
      fn new(a: A, b: B) -> Self { return Self { a, b }; }
      fn first(&self) -> A { return self.a; }
      fn set_first(&mut self, a: A) { self.a = a; }
      fn swap(self) -> Pair<B, A> { return Pair { a: self.b, b: self.a }; }
    }
  ` + main(`
    var p = Pair::new(1, "x");
    p.set_first(10);
    print(to_string(p.first()));
    let q = p.swap();
    print(q.a);
    print(to_string(q.b));
    let r: Pair<int8, int8> = Pair::new(1, 2);
    print(to_string(r.first()));
  `);
  assert.deepEqual(run(src), ['10', 'x', '10', '1']);
  assert.deepEqual(codes(src.replace('p.set_first(10);', 'p.set_first("s");')), ['E0200']);
  assert.deepEqual(codes(src.replace('Pair::new(1, "x")', 'Pair::new(1)')), ['E0216']);
});

test('generic enum with impl', () => {
  assert.deepEqual(run(`
    enum Opt<T> { Some(T), Nothing }
    impl<T> Opt<T> {
      fn is_some(&self) -> bool { match *self { Opt::Some(x) => true, Opt::Nothing => false } }
      fn or(self, d: T) -> T { match self { Opt::Some(x) => x, Opt::Nothing => d } }
    }
  ` + main(`
    let a = Opt::Some(3);
    let b: Opt<int32> = Opt::Nothing;
    print(to_string(a.is_some())); print(to_string(b.is_some()));
    print(to_string(a.or(9))); print(to_string(b.or(9)));
  `)), ['true', 'false', '3', '9']);
});

test('trait bounds are enforced at instantiation, including impls on primitives', () => {
  const t = `trait Describe { fn describe(&self) -> string; }
    impl Describe for int32 { fn describe(&self) -> string { return "int " + to_string(*self); } }
    struct Cat {} impl Describe for Cat { fn describe(&self) -> string { return "cat"; } }
    struct Rock {}
    fn show<T: Describe>(x: &T) -> string { return x.describe(); } `;
  assert.deepEqual(run(t + main('print(show(&5)); print(show(&Cat {}));')), ['int 5', 'cat']);
  assert.deepEqual(codes(t + main('let r = Rock {}; show(&r);')), ['E0230']);
  assert.deepEqual(codes(t + main('show(&"s");')), ['E0230']);
  assert.deepEqual(codes('fn f<T: Nope>(x: T) {} ' + main('f(1);')), ['E0101']);
  assert.deepEqual(codes(t + 'struct Holder<T: Describe> { v: T } ' + main('let h = Holder { v: Rock {} };')), ['E0230']);
  assert.deepEqual(codes(t + 'struct Holder<T: Describe> { v: T } ' + main('let h = Holder { v: Cat {} };')), []);
});

test('impl bounds: methods exist only where the bound holds', () => {
  const src = `trait Named { fn name(&self) -> string; }
    struct A {} impl Named for A { fn name(&self) -> string { return "a"; } }
    struct B {}
    struct W<T> { v: T }
    impl<T: Named> W<T> { fn label(&self) -> string { return self.v.name(); } }`;
  assert.deepEqual(run(src + main('let w = W { v: A {} }; print(w.label());')), ['a']);
  assert.deepEqual(codes(src + main('let w = W { v: B {} }; w.label();')), ['E0225']);
});

test('traits implemented for generic types', () => {
  assert.deepEqual(run(`
    trait Size { fn size(&self) -> int32; }
    struct Bag<T> { items: [T] }
    impl<T> Size for Bag<T> { fn size(&self) -> int32 { return len(self.items) as int32; } }
    fn total<S: Size>(s: &S) -> int32 { return s.size(); }
  ` + main('let b = Bag { items: [1, 2, 3] }; print(to_string(total(&b)));')), ['3']);
});

test('generics interact with contracts and invariants', () => {
  const src = `struct Range<T> { lo: T, hi: T, invariant lo <= hi }
    fn width<T>(r: &Range<T>) -> T require r.lo <= r.hi { return r.hi - r.lo; } `;
  assert.deepEqual(run(src + main('let r = Range { lo: 2, hi: 9 }; print(to_string(width(&r)));')), ['7']);
  assert.throws(() => run(src + main('let r = Range { lo: 9, hi: 2 };')), (e) => e instanceof Trap && /invariant/.test(e.message));
});

test('runaway instantiation terminates with an error', () => {
  const r = codes('fn f<T>(x: T) { let y: ?T = none; f(y); } ' + main('f(1);'));
  assert.ok(r.includes('E0233'));
});

test('generic definitions are validated structurally', () => {
  assert.deepEqual(codes('fn f<T>() {} fn f() {}'), ['E0102']);
  assert.deepEqual(codes('struct S<T> {} struct S {}'), ['E0102']);
  assert.deepEqual(codes('struct S<T> { v: Missing }  fn main() { let s: S<int32> = S { v: 1 }; }').includes('E0101'), true);
});

test('programs with generic errors do not run', () => {
  assert.throws(() => run('fn id<T>(x: T) -> T { return x; } ' + main('id();')), CheckFailed);
});

test('examples: generics', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../examples/generics.ruu', import.meta.url), 'utf8');
  assert.deepEqual(run(src), ['3', 'b', '2', 'int 7', 'x']);
});

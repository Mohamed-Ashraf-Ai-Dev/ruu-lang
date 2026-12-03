import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, Trap, CheckFailed } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';
import { parse, ParseError } from '../compiler/parser/parser.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

const COUNTER = `
  struct Counter { n: int32, step: int32, invariant n >= 0 }
  impl Counter {
    fn new(step: int32) -> Self { return Self { n: 0, step }; }
    fn inc(&mut self) { self.n += self.step; }
    fn get(&self) -> int32 { return self.n; }
    fn into_n(self) -> int32 { return self.n; }
    fn add_twice(&mut self) { self.inc(); self.inc(); }
  }
`;

test('inherent methods: constructor, &self, &mut self, by-value self, chaining through self', () => {
  assert.deepEqual(run(COUNTER + main(`
    var c = Counter::new(5);
    c.inc();
    c.add_twice();
    print(to_string(c.get()));
    print(to_string(c.into_n()));
    print(to_string(Counter::get(&c)));
  `)), ['15', '15', '15']);
});

test('by-value self copies; &mut self mutates the original', () => {
  assert.deepEqual(run(COUNTER + `fn consume(mut c: Counter) -> int32 { c.inc(); return c.n; }` + main(`
    var a = Counter::new(1);
    var b = a;
    b.inc();
    print(to_string(a.get()));
    print(to_string(b.get()));
    print(to_string(consume(a)));
    print(to_string(a.get()));
  `)), ['0', '1', '1', '0']);
});

test('receivers: temporaries and references', () => {
  assert.deepEqual(run(COUNTER + `
    fn make() -> Counter { return Counter::new(7); }
    fn bump(c: &mut Counter) { c.inc(); c.inc(); }
    fn read(c: &Counter) -> int32 { return c.get(); }` + main(`
    print(to_string(make().get()));
    var c = Counter::new(2);
    bump(&mut c);
    print(to_string(read(&c)));
  `)), ['0', '4']);
});

test('methods on enums with match self', () => {
  assert.deepEqual(run(`
    enum Shape { Dot, Circle(float64), Rect(float64, float64) }
    impl Shape {
      fn area(&self) -> float64 {
        match *self { Shape::Dot => 0.0, Shape::Circle(r) => r * r * 3.0, Self::Rect(w, h) => w * h }
      }
      fn unit() -> Self { return Self::Rect(1.0, 1.0); }
    }
  ` + main(`print(to_string(Shape::unit().area())); let s = Shape::Circle(2.0); print(to_string(s.area()));`)),
  ['1.0', '12.0']);
});

test('contracts and invariants apply to methods', () => {
  const src = `
    struct Acct { bal: int64, invariant bal >= 0 }
    impl Acct {
      fn withdraw(&mut self, amt: int64) -> int64
        require amt > 0
        ensure result == old(self.bal) - amt
      { self.bal -= amt; return self.bal; }
    }
  `;
  assert.deepEqual(run(src + main('var a = Acct { bal: 100 }; print(to_string(a.withdraw(30)));')), ['70']);
  assert.throws(() => run(src + main('var a = Acct { bal: 10 }; a.withdraw(30);')), (e) => e instanceof Trap && /invariant/.test(e.message));
  assert.throws(() => run(src + main('var a = Acct { bal: 10 }; a.withdraw(0);')), (e) => e instanceof Trap && /precondition/.test(e.message));
});

test('traits: conformance is checked', () => {
  const tr = 'trait Area { fn area(&self) -> float64; fn name(&self) -> string; } struct Sq { s: float64 } ';
  assert.deepEqual(codes(tr + 'impl Area for Sq { fn area(&self) -> float64 { return self.s * self.s; } fn name(&self) -> string { return "sq"; } }'), []);
  assert.deepEqual(codes(tr + 'impl Area for Sq { fn area(&self) -> float64 { return 1.0; } }'), ['E0220']);
  assert.deepEqual(codes(tr + 'impl Area for Sq { fn area(&self) -> int32 { return 1; } fn name(&self) -> string { return "x"; } }'), ['E0221']);
  assert.deepEqual(codes(tr + 'impl Area for Sq { fn area(self) -> float64 { return 1.0; } fn name(&self) -> string { return "x"; } }'), ['E0221']);
  assert.deepEqual(codes(tr + 'impl Area for Sq { fn area(&self) -> float64 { return 1.0; } fn name(&self) -> string { return "x"; } fn extra(&self) {} }'), ['E0222']);
  assert.deepEqual(codes('struct Sq {} impl Nope for Sq {}'), ['E0101']);
});

test('trait methods are callable on the implementing type', () => {
  assert.deepEqual(run(`
    trait Named { fn name(&self) -> string; }
    struct Dog {}
    impl Named for Dog { fn name(&self) -> string { return "dog"; } }
  ` + main('let d = Dog {}; print(d.name());')), ['dog']);
});

test('method call errors', () => {
  assert.deepEqual(codes(COUNTER + main('let c = Counter::new(1); c.nope();')), ['E0225']);
  assert.deepEqual(codes(COUNTER + main('let c = Counter::new(1); c.new(2);')), ['E0226']);
  assert.deepEqual(codes(COUNTER + main('let c = Counter::new(1); c.inc();')), ['E0300']);
  assert.deepEqual(codes(COUNTER + main('var c = Counter::new(1); c.inc(5);')), ['E0216']);
  assert.deepEqual(codes(COUNTER + 'fn f(c: &Counter) { c.inc(); }'), ['E0300']);
  assert.deepEqual(codes(COUNTER + 'fn f(c: &mut Counter) { c.inc(); }'), []);
  assert.deepEqual(codes(COUNTER + 'fn make() -> Counter { return Counter::new(1); } ' + main('make().inc();')), ['E0304']);
  assert.deepEqual(codes(main('let x = 5; x.foo();')), ['E0225']);
  assert.deepEqual(codes(COUNTER + main('let x = Counter::missing(1);')), ['E0100']);
});

test('method argument types are checked', () => {
  const s = 'struct A { v: int32 } impl A { fn set(&mut self, v: int32) { self.v = v; } } ';
  assert.deepEqual(codes(s + main('var a = A { v: 1 }; a.set("x");')), ['E0200']);
  assert.deepEqual(codes(s + main('var a = A { v: 1 }; a.set(300);')), []);
});

test('impl structure errors', () => {
  assert.deepEqual(codes('impl ?int32 { fn f() {} }'), ['E0223']);
  assert.deepEqual(codes('impl Missing { fn f() {} }'), ['E0101']);
  assert.deepEqual(codes('struct S {} impl S { fn f() {} fn f() {} }'), ['E0102']);
  assert.deepEqual(codes('fn f(self) {}'), ['E0224']);
  assert.deepEqual(codes('fn f() -> Self { }'), ['E0224']);
  assert.deepEqual(codes('struct S {} impl<T> S { fn f() {} }'), ['E0234']);
  // Generic methods are supported now: one copy per set of type arguments.
  assert.deepEqual(codes('struct S {} impl S { fn f<T>() {} }'), []);
});

test('self-typed things resolve in the right impl', () => {
  assert.deepEqual(run(`
    struct P { x: int32 }
    impl P { fn mk(x: int32) -> Self { return Self { x }; } fn twice(&self) -> Self { return Self::mk(self.x * 2); } }
  ` + main('print(to_string(P::mk(4).twice().x));')), ['8']);
});

test('shield interacts with methods: no by-value receiver copy', () => {
  const s = 'struct K { s: secret } impl K { fn take(self) {} } ';
  assert.deepEqual(codes(s + main('shield let k = crypto::random_secret(8); let w = K { s: crypto::random_secret(8) }; w.take();')), []);
});

test('parser: &self and &mut self, and misuse', () => {
  const m = parse('impl A { fn f(&self, x: int32) {} fn g(&mut self) {} fn h(mut self) {} }').items[0].methods;
  assert.deepEqual(m.map((f) => [f.params[0].ref ?? false, f.params[0].refMut ?? false, f.params[0].mut]), [[true, false, false], [true, true, false], [false, false, true]]);
  assert.throws(() => parse('fn f(&x) {}'), ParseError);
});

test('programs with method errors do not run', () => {
  assert.throws(() => run(COUNTER + main('let c = Counter::new(1); c.inc();')), CheckFailed);
});

test('examples: shapes2 (methods, traits, invariants)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../examples/shapes2.ruu', import.meta.url), 'utf8');
  const out = [];
  assert.throws(() => runSource(src, { out: (s) => out.push(s) }), (e) => e instanceof Trap && /invariant/.test(e.message));
  assert.deepEqual(out, ['rect 24.0', 'circle 12.0']);
});

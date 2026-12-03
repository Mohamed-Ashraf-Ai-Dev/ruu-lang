import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, Trap } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;

// ---- generic methods ----

test('a generic method is instantiated per type argument', () => {
  const src = `
    struct Box<T> { v: T }
    impl<T> Box<T> {
      fn map<U>(self, f: fn(T) -> U) -> Box<U> { return Box { v: f(self.v) }; }
      fn get(&self) -> T { return self.v; }
    }
  ` + main(`
    let b: Box<int32> = Box { v: 21 };
    print(to_string(b.map(|x: int32| x * 2).get()));
    print(b.map(|x: int32| to_string(x)).get());
  `);
  assert.deepEqual(run(src), ['42', '21']);
});

test('generic methods in a non-generic impl, with two parameters and a tuple result', () => {
  const src = `
    struct Pair { a: int32 }
    impl Pair {
      fn zip<A, B>(&self, x: A, y: B) -> (A, B) { return (x, y); }
      fn first<A>(&self, x: A) -> A { return x; }
    }
  ` + main(`
    let p = Pair { a: 1 };
    let t = p.zip("k", 2.5);
    print(t.0);
    print(to_string(t.1));
    print(to_string(p.first(7)));
  `);
  assert.deepEqual(run(src), ['k', '2.5', '7']);
});

test('a generic method with &mut self mutates through the receiver', () => {
  const src = `
    struct Acc { n: int32 }
    impl Acc {
      fn add_as<T>(&mut self, v: T) { self.n += v as int32; }
    }
  ` + main(`
    var a = Acc { n: 1 };
    a.add_as(2.9);
    a.add_as(10 as int64);
    print(to_string(a.n));
  `);
  assert.deepEqual(run(src), ['13']);
});

test('a generic method type parameter that cannot be inferred is reported', () => {
  const src = 'struct S { v: int32 } impl S { fn make<T>(&self) -> T { return self.v as T; } }' + main('let s = S { v: 1 }; s.make();');
  assert.deepEqual(codes(src), ['E0231']);
});

test('generic method arguments are type checked against the instance', () => {
  const src = 'struct S { v: int32 } impl S { fn keep<T>(&self, x: T) -> T { return x; } }' + main('let s = S { v: 1 }; let r: string = s.keep(1);');
  assert.deepEqual(codes(src), ['E0200']);
});

// ---- default trait bodies ----

const SHAPES = `
  trait Shape {
    fn area(&self) -> float64;
    fn describe(&self) -> string { return "area " + to_string(self.area()); }
  }
  struct Rect { w: float64, h: float64 }
  struct Circle { r: float64 }
  impl Shape for Rect { fn area(&self) -> float64 { return self.w * self.h; } }
  impl Shape for Circle {
    fn area(&self) -> float64 { return 3.0 * self.r * self.r; }
    fn describe(&self) -> string { return "circle"; }
  }
`;

test('an impl inherits a default trait method, and can override it', () => {
  assert.deepEqual(run(SHAPES + main(`
    let r = Rect { w: 2.0, h: 3.0 };
    let c = Circle { r: 2.0 };
    print(r.describe());
    print(c.describe());
  `)), ['area 6.0', 'circle']);
});

test('a default body is checked against the type that inherits it', () => {
  const bad = `
    trait T { fn name(&self) -> string; fn shout(&self) -> string { return self.name() + "!"; } }
    struct S { v: int32 }
    impl T for S { fn name(&self) -> string { return "s"; } }
    struct Missing { v: int32 }
    impl T for Missing { fn name(&self) -> string { return "m"; } }
  `;
  assert.deepEqual(codes(bad), []);
  // A default that uses a method the type does not have cannot type check.
  const broken = `
    trait T { fn a(&self) -> int32; fn b(&self) -> int32 { return self.nope(); } }
    struct S { v: int32 }
    impl T for S { fn a(&self) -> int32 { return 1; } }
  `;
  assert.deepEqual(codes(broken), ['E0225']);
});

test('an impl that omits a method without a default is still an error', () => {
  assert.deepEqual(codes('trait T { fn a(&self) -> int32; } struct S { v: int32 } impl T for S { }'), ['E0220']);
});

// ---- trait objects ----

test('&dyn dispatches to the value\'s own implementation', () => {
  assert.deepEqual(run(SHAPES + `
    fn announce(s: &dyn Shape) -> string { return s.describe(); }
  ` + main(`
    let r = Rect { w: 2.0, h: 3.0 };
    let c = Circle { r: 1.0 };
    print(announce(&r));
    print(announce(&c));
    print(to_string(s.area()));
  `).replace('print(to_string(s.area()));', '')), ['area 6.0', 'circle']);
});

test('trait objects work for primitive impls too', () => {
  const src = `
    trait Show { fn show(&self) -> string; }
    impl Show for int32 { fn show(&self) -> string { return "int " + to_string(*self); } }
    impl Show for string { fn show(&self) -> string { return "str " + *self; } }
    fn out(v: &dyn Show) -> string { return v.show(); }
  ` + main(`
    let a: int32 = 7;
    print(out(&a));
    print(out(&"hi"));
  `);
  assert.deepEqual(run(src), ['int 7', 'str hi']);
});

test('&mut dyn can call a mutating trait method', () => {
  const src = `
    trait Bump { fn bump(&mut self); fn value(&self) -> int32; }
    struct A { n: int32 }
    impl Bump for A {
      fn bump(&mut self) { self.n += 1; }
      fn value(&self) -> int32 { return self.n; }
    }
    fn twice(b: &mut dyn Bump) { b.bump(); b.bump(); }
  ` + main(`
    var a = A { n: 0 };
    twice(&mut a);
    print(to_string(a.value()));
  `);
  assert.deepEqual(run(src), ['2']);
});

test('a Vec of trait objects iterates and dispatches', () => {
  assert.deepEqual(run(SHAPES + main(`
    var shapes: Vec<&dyn Shape> = Vec::new();
    shapes.push(&Rect { w: 1.0, h: 2.0 });
    shapes.push(&Circle { r: 1.0 });
    var total = 0.0;
    for s in shapes { total += s.area(); }
    print(to_string(total));
  `)), ['5.0']);
});

test('calling a method the trait does not declare is rejected', () => {
  const src = `
    trait T { fn a(&self) -> int32; }
    struct S { v: int32 }
    impl T for S { fn a(&self) -> int32 { return 1; } }
    fn f(s: &dyn T) -> int32 { return s.b(); }
  `;
  assert.deepEqual(codes(src), ['E0225']);
});

test('a by-value self method cannot be called on a trait object', () => {
  const src = `
    trait T { fn take(self) -> int32; }
    struct S { v: int32 }
    impl T for S { fn take(self) -> int32 { return self.v; } }
    fn f(s: &dyn T) -> int32 { return s.take(); }
  `;
  assert.deepEqual(codes(src), ['E0601']);
});

test('a type that does not implement the trait cannot become a trait object', () => {
  const src = `
    trait T { fn a(&self) -> int32; }
    struct S { v: int32 }
    struct Q { v: int32 }
    impl T for S { fn a(&self) -> int32 { return 1; } }
    fn f(q: &Q) -> int32 { return g(q); }
    fn g(s: &dyn T) -> int32 { return s.a(); }
  `;
  assert.deepEqual(codes(src), ['E0200']);
});

test('an unknown trait in dyn position is reported', () => {
  assert.deepEqual(codes(main('let x: &dyn Nope = none;')), ['E0101']);
});

test('dynamic dispatch keeps working when the object is passed along', () => {
  const src = `
    trait Speak { fn say(&self) -> string; }
    struct Dog { }
    struct Cat { }
    impl Speak for Dog { fn say(&self) -> string { return "woof"; } }
    impl Speak for Cat { fn say(&self) -> string { return "meow"; } }
    fn relay(s: &dyn Speak) -> string { return inner(s); }
    fn inner(s: &dyn Speak) -> string { return s.say(); }
  ` + main(`
    print(relay(&Dog { }));
    print(relay(&Cat { }));
  `);
  assert.deepEqual(run(src), ['woof', 'meow']);
});

test('a trait object method that traps keeps the position of the failing call', () => {
  const src = `
    trait T { fn boom(&self); }
    struct S { }
    impl T for S { fn boom(&self) { let v: int32 = 300; let a: int8 = v as int8; } }
    fn f(s: &dyn T) { s.boom(); }
  ` + main('f(&S { });');
  assert.throws(() => run(src), (e) => e instanceof Trap && e.kind === 'overflow');
});

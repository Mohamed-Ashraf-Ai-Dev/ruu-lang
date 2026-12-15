import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const ok = (src) => {
  const r = checkSource(src);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), [], 'expected no errors');
  return r;
};
const fn = (body, sig = 'fn f()') => `${sig} { ${body} }`;

test('a realistic valid program checks cleanly', () => {
  ok(`
    struct Account { id: secure_id, balance: money, invariant balance >= 0d }
    enum Shape { Dot, Circle(float64), Rect(float64, float64) }
    const LIMIT: uint32 = 1_000;
    fn area(s: Shape) -> float64 {
      match s {
        Shape::Dot => 0.0,
        Shape::Circle(r) => r * r * 3.14,
        Shape::Rect(w, h) => w * h,
      }
    }
    fn deposit(a: Account, amt: money) -> money
      require amt > 0d
      ensure result == old(a.balance) + amt
    {
      a.balance + amt
    }
    fn sum(n: uint32) -> uint32 {
      var t: uint32 = 0;
      for i in 0..n { t += i; }
      return t;
    }`);
});

test('literal inference follows the expected type', () => {
  const r = ok(fn('let a: int64 = 1 + 2; let b = 5; let c: uint8 = 255; let d: ?int16 = 7;'));
  const f = r.env.fns.get('f').node;
  assert.equal(f.body.stmts[0].init.ty.name, 'int64');
  assert.equal(f.body.stmts[1].init.ty.name, 'int32');
});

test('integer literal overflow is detected at compile time', () => {
  assert.deepEqual(errs(fn('let a: int8 = 128;')), ['E0210']);
  assert.deepEqual(errs(fn('let a: uint8 = 256;')), ['E0210']);
  assert.deepEqual(errs(fn('let a: int8 = -129;')), ['E0210']);
  ok(fn('let a: int8 = -128;'));
  assert.deepEqual(errs(fn('let a: uint8 = -1;')), ['E0201']);
  ok(fn('let a: uint128 = 340282366920938463463374607431768211455;'));
});

test('no implicit numeric conversions', () => {
  assert.deepEqual(errs(fn('let a: int32 = 1; let b: int64 = 2; let c = a + b;')), ['E0201']);
  assert.deepEqual(errs(fn('let a: float64 = 1;')), ['E0200']);
  ok(fn('let a: int32 = 1; let b: int64 = 2; let c = (a as int64) + b;'));
});

test('decimal and money rules', () => {
  assert.deepEqual(errs(fn('let a = 1d / 3d;')), ['E0211']);
  assert.deepEqual(errs(fn('let a: money = 1d; let b = a / 2d;')), ['E0211']);
  assert.deepEqual(errs(fn('let a: money = 1d; let b: decimal = 2d; let c = a + b;')), ['E0201']);
  ok(fn('let a: money = 1d; let b: money = 2d; let c = a + b; let d = a * 3d; let e = 3d * a;'));
  assert.deepEqual(errs(fn('let f = 1.5; let d = f as decimal;')), ['E0207']);
  ok(fn('let d: decimal = 2d; let i = d as int64; let m = d as money;'));
});

test('secret values cannot be compared or converted', () => {
  assert.deepEqual(errs(fn('a == b;', 'fn f(a: secret, b: secret)')), ['E0301']);
  assert.deepEqual(errs(fn('let s = a as string;', 'fn f(a: secret)')), ['E0303']);
});

test('mutability and assignment', () => {
  assert.deepEqual(errs(fn('let x = 1; x = 2;')), ['E0300']);
  ok(fn('var x = 1; x = 2; x += 3;'));
  assert.deepEqual(errs(fn('p.x = 1;', 'fn f(p: P)') + ' struct P { x: int32 }'), ['E0300']);
  ok(fn('p.x = 1;', 'fn f(mut p: P)') + ' struct P { x: int32 }');
  assert.deepEqual(errs('const K: int32 = 1; fn f() { K = 2; }'), ['E0300']);
  assert.deepEqual(errs(fn('1 = 2;')), ['E0304']);
});

test('bool conditions and operators', () => {
  assert.deepEqual(errs(fn('if 1 { }')), ['E0200']);
  assert.deepEqual(errs(fn('while "x" { }')), ['E0200']);
  assert.deepEqual(errs(fn('let a = !1;')), ['E0201']);
  ok(fn('let a = 1 < 2 && 3 >= 1 || false;'));
});

test('returns and divergence', () => {
  assert.deepEqual(errs('fn f() -> int32 { }'), ['E0204']);
  assert.deepEqual(errs('fn f() -> int32 { return "x"; }'), ['E0200']);
  assert.deepEqual(errs('fn f() { return 1; }'), ['E0200']);
  ok('fn f(b: bool) -> int32 { if b { return 1; } else { return 2; } }');
  assert.deepEqual(errs('fn f(b: bool) -> int32 { if b { return 1; } }'), ['E0204']);
  assert.deepEqual(errs('fn f(b: bool) -> int32 { if b { return 1; } let x = 1; }'), ['E0204']);
  ok('fn f() -> int32 { loop { } }');
  assert.deepEqual(errs('fn f() -> int32 { loop { break; } }'), ['E0204']);
});

test('names and types must exist, duplicates are rejected', () => {
  assert.deepEqual(errs(fn('y;')), ['E0100']);
  assert.deepEqual(errs(fn('let x: Nope = 1;')), ['E0101']);
  assert.deepEqual(errs('fn f() {} fn f() {}'), ['E0102']);
  assert.deepEqual(errs(fn('let x = 1; let x = 2;')), ['E0102']);
  ok(fn('let x = 1; { let x = 2; }'));
  assert.deepEqual(errs('type A = B; type B = A;'), ['E0103']);
});

test('calls: arity, argument types, callability', () => {
  const g = 'fn g(a: int32, b: bool) -> int32 { return a; } ';
  assert.deepEqual(errs(g + fn('g(1);')), ['E0216']);
  assert.deepEqual(errs(g + fn('g(1, 2);')), ['E0200']);
  assert.deepEqual(errs(fn('let x = 1; x(2);')), ['E0217']);
  ok(g + fn('let r: int32 = g(1, true);'));
  ok(fn('print("hi");'));
});

test('structs: fields, literals, shorthand', () => {
  const s = 'struct P { x: int32, y: int32 } ';
  ok(s + fn('let x = 1; let p = P { x, y: 2 }; let z: int32 = p.y;'));
  assert.deepEqual(errs(s + fn('let p = P { x: 1 };')), ['E0215']);
  assert.deepEqual(errs(s + fn('let p = P { x: 1, y: 2, z: 3 };')), ['E0208']);
  assert.deepEqual(errs(s + fn('let p = P { x: 1, y: true };')), ['E0200']);
  assert.deepEqual(errs(s + fn('let p = P { x: 1, y: 2 }; p.q;')), ['E0208']);
});

test('arrays, indexing and static bounds checks', () => {
  ok(fn('let a = [1, 2, 3]; let x: int32 = a[2]; let n: uint64 = len(a);'));
  assert.deepEqual(errs(fn('let a = [1, 2, 3]; a[3];')), ['E0218']);
  assert.deepEqual(errs(fn('let a = [1, 2]; let i: int32 = 0; a[i];')), ['E0209']);
  assert.deepEqual(errs(fn('let a = [1, 2]; a["x"];')), ['E0209']);
  assert.deepEqual(errs(fn('let a = [1, true];')), ['E0200']);
  assert.deepEqual(errs(fn('let a = [];')), ['E0202']);
});

test('optionals', () => {
  ok(fn('let a: ?int32 = none; let b: ?int32 = 5; let c: int32 = a ?? 0;'));
  assert.deepEqual(errs(fn('let a = none;')), ['E0202']);
  assert.deepEqual(errs(fn('let a: int32 = 1; let b = a ?? 0;')), ['E0201']);
  assert.deepEqual(errs(fn('let a: ?int32 = none; let b: int32 = a;')), ['E0200']);
});

test('match: exhaustiveness and pattern typing', () => {
  const e = 'enum E { A, B(int32), C } ';
  assert.deepEqual(errs(e + fn('match x { E::A => 1, E::B(n) => n }', 'fn f(x: E) -> int32')), ['E0213']);
  ok(e + fn('match x { E::A => 1, E::B(n) => n, E::C => 3 }', 'fn f(x: E) -> int32'));
  ok(e + fn('match x { E::A => 1, _ => 2 }', 'fn f(x: E) -> int32'));
  assert.deepEqual(errs(fn('match x { 1 => 1, 2 => 2 }', 'fn f(x: int32) -> int32')), ['E0213']);
  ok(fn('match b { true => 1, false => 0 }', 'fn f(b: bool) -> int32'));
  assert.deepEqual(errs(fn('match b { true => 1 }', 'fn f(b: bool) -> int32')), ['E0213']);
  assert.deepEqual(errs(e + fn('match x { E::A => 1, E::B => 2, _ => 3 }', 'fn f(x: E) -> int32')), ['E0212']);
  assert.deepEqual(errs(fn('match x { "a" => 1, _ => 2 }', 'fn f(x: int32) -> int32')), ['E0212']);
  assert.deepEqual(errs(fn('match x { 1 => 1, _ => "s" }', 'fn f(x: int32) -> int32')), ['E0200']);
  assert.deepEqual(errs(e + fn('match x { E::A if c => 1, E::B(_) => 2, E::C => 3 }', 'fn f(x: E, c: bool) -> int32')), ['E0213']);
});

test('contracts: old() only in ensure, clauses must be bool', () => {
  assert.deepEqual(errs('fn f(x: int32) -> int32 require old(x) > 0 { return x; }'), ['E0305']);
  assert.deepEqual(errs(fn('old(x);', 'fn f(x: int32)')), ['E0305']);
  assert.deepEqual(errs('fn f(x: int32) require x { }'), ['E0200']);
  assert.deepEqual(errs('struct S { a: int32, invariant a }'), ['E0200']);
  ok('fn f(mut x: int32) ensure x == old(x) { }');
  assert.deepEqual(errs('fn f() ensure result == 1 { }'), ['E0100']);
});

test('loops: break/continue placement and for-loop typing', () => {
  assert.deepEqual(errs(fn('break;')), ['E0206']);
  ok(fn('while true { if true { break; } continue; }'));
  assert.deepEqual(errs(fn('for i in 5 { }')), ['E0214']);
  ok(fn('let n: uint64 = 3; for i in 0..n { let j: uint64 = i; } for x in [1, 2] { let y: int32 = x; }'));
  assert.deepEqual(errs(fn('for i in 0..10 { i = 1; }')), ['E0300']);
});

test('references and borrows', () => {
  ok(fn('var x = 1; let r = &mut x; *r = 2;'));
  assert.deepEqual(errs(fn('let x = 1; let r = &mut x;')), ['E0300']);
  assert.deepEqual(errs(fn('var x = 1; let r = &x; *r = 2;')), ['E0300']);
});

test('if as an expression', () => {
  ok(fn('let a = if true { 1 } else { 2 };'));
  assert.deepEqual(errs(fn('let a = if true { 1 } else { "x" };')), ['E0200']);
  assert.deepEqual(errs(fn('let a: int32 = if true { 1 };')), ['E0205']);
});

test('unsupported features fail loudly instead of being ignored', () => {
  assert.deepEqual(errs('trait T<X> { fn a(self); }').includes('E0900'), true);
  assert.deepEqual(errs('trait T { fn a<X>(self); }').includes('E0900'), true);
  assert.deepEqual(errs('async fn f() {}').includes('E0800'), true);
  assert.deepEqual(errs('fn f() { await g(); }').includes('E0800'), true);
});

test('features that used to be unsupported now have real rules', () => {
  // A closure whose parameter type cannot be inferred is an error, not a guess.
  assert.deepEqual(errs(fn('let c = |x| x;')), ['E0410']);
  // `?` needs an optional and a function that can return none.
  assert.deepEqual(errs(fn('let a: ?int32 = none; let b = a?;')), ['E0501']);
  assert.deepEqual(errs('fn f(x: int32) -> ?int32 { return x?; }'), ['E0500']);
  // Generic methods and default trait bodies are accepted.
  assert.deepEqual(errs('struct S {} impl S { fn f<T>(x: T) -> T { return x; } }'), []);
  assert.deepEqual(errs('trait T { fn a(&self) -> int32; fn b(&self) -> int32 { return 1; } }'), []);
});

test('imports warn because modules are not implemented', () => {
  const r = checkSource('import std.crypto;');
  assert.equal(r.ok, true);
  assert.equal(r.diagnostics[0].code, 'W0001');
});

test('diagnostics carry source positions', () => {
  const d = checkSource('fn f() {\n  let a: int8 = 300;\n}').diagnostics[0];
  assert.equal(d.line, 2);
  assert.equal(d.code, 'E0210');
});

test('one error does not cascade into many', () => {
  assert.equal(errs(fn('let a = missing; let b = a + 1; let c = b * 2;')).length, 1);
});

test('shift amount does not decide the result type', () => {
  ok(fn('let s: uint32 = 3; let a: int64 = 1 << s; let b: uint8 = 1 >> s;'));
});

// E0210 NAMES THE FIX, NOT JUST THE FAILURE. Ruu has no literal suffix and no implicit widening - an
// annotation is the intended spelling and it already works - so a message that says only "does not fit
// in int32" sends the writer looking for a bug in their arithmetic instead of at their missing type.
// These tests pin the WORDING, not only the code: the code-only assertion beside them is what let the
// message drift in the first place.
const e0210 = (src) => checkSource(src).diagnostics.find((d) => d.code === 'E0210');

test('E0210 on an oversized literal names the annotation as the fix', () => {
  const d = e0210(fn('let x = 1099511628211;'));
  assert.ok(d, 'expected E0210');
  assert.match(d.message, /annotate the binding or the parameter/, 'the message must name the fix');
  assert.match(d.message, /int64 = 1099511628211/, 'and show the annotated form with the literal the writer typed');
  assert.match(d.message, /nothing supplies one/, 'and say why the type defaulted');
});

test('E0210 on a negated oversized literal names it too, with the sign kept', () => {
  const d = e0210(fn('let x = -3750763034362895579;'));
  assert.ok(d, 'expected E0210');
  assert.match(d.message, /int64 = -3750763034362895579/, 'the example must keep the sign the writer typed');
});

test('E0210 where a type IS in view says the type is too small, not that one is missing', () => {
  const d = e0210(fn('let a: int8 = 300;'));
  assert.ok(d, 'expected E0210');
  assert.match(d.message, /the type in view is too small/);
  assert.doesNotMatch(d.message, /nothing supplies one/, 'a present annotation is not a missing one');
});

test('the annotated form the message recommends is accepted', () => {
  ok(fn('let x: int64 = 1099511628211; let y: int64 = -3750763034362895579;'));
});

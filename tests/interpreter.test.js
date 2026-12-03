import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runSource, runTests, makeInterp, Trap, CheckFailed } from '../compiler/interpreter/interpreter.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const main = (body) => `fn main() { ${body} }`;
const trap = (src) => { try { run(src); } catch (e) { if (e instanceof Trap) return e.kind; throw e; } return null; };
const example = (n) => readFileSync(new URL(`../examples/${n}.ruu`, import.meta.url), 'utf8');

test('hello and string handling', () => {
  assert.deepEqual(run(main('print("a" + "b"); print(to_string(len("héllo")));')), ['ab', '5']);
});

test('examples: fib', () => {
  assert.deepEqual(run(example('fib')), ['55', '2880067194370816120']);
});

test('examples: bank contracts trap on the invariant', () => {
  const out = [];
  assert.throws(() => runSource(example('bank'), { out: (s) => out.push(s) }), (e) => e instanceof Trap && /invariant/.test(e.message));
  assert.deepEqual(out, ['60.25', 'Account { owner: Mona, balance: 60.25 }']);
});

test('examples: exact decimals and explicit rounding', () => {
  assert.deepEqual(run(example('interest')), ['35.00000', '2.92', 'true']);
});

test('examples: enums, match and ruu test', () => {
  assert.deepEqual(run(example('shapes')), ['7.0', 'Shape::Circle(1.5)']);
  assert.deepEqual(runTests(example('shapes')), [{ name: 'test_areas', ok: true }]);
});

test('checked arithmetic traps instead of wrapping', () => {
  assert.equal(trap(main('var a: int8 = 127; a += 1;')), 'overflow');
  assert.equal(trap(main('var a: uint8 = 0; a -= 1;')), 'overflow');
  assert.equal(trap(main('let a: int32 = -2147483647 - 1; let b = -a;')), 'overflow');
  assert.equal(trap(main('let a: int8 = -128; let b: int8 = -1; let c = a / b;')), 'overflow');
  assert.equal(trap(main('var a: uint64 = 18446744073709551615; a *= 2;')), 'overflow');
  assert.deepEqual(run(main('let a: uint128 = 340282366920938463463374607431768211455; print(to_string(a));')), ['340282366920938463463374607431768211455']);
});

test('division, shifts and casts', () => {
  assert.equal(trap(main('let z: int32 = 0; let a = 1 / z;')), 'divzero');
  assert.equal(trap(main('let z: int32 = 0; let a = 1 % z;')), 'divzero');
  assert.equal(trap(main('let s: uint32 = 40; let a: int32 = 1 << s;')), 'overflow');
  assert.deepEqual(run(main('let a: uint8 = 200; print(to_string(a << 1)); print(to_string(-7 / 2)); print(to_string(-7 % 2));')), ['144', '-3', '-1']);
  assert.equal(trap(main('let a: int64 = 300; let b = a as uint8;')), 'overflow');
  assert.deepEqual(run(main('let a: float64 = 3.9; print(to_string(a as int32)); let d: decimal = 7.9d; print(to_string(d as int64));')), ['3', '7']);
  assert.equal(trap(main('let a: float64 = 1.0e0; let big: float64 = a * a;')) === null, true);
});

test('bounds checking', () => {
  assert.equal(trap(main('let a = [1, 2, 3]; let i: uint64 = 3; let x = a[i];')), 'bounds');
  assert.deepEqual(run(main('var a = [1, 2, 3]; let i: uint64 = 1; a[i] = 9; print(to_string(a));')), ['[1, 9, 3]']);
});

test('decimal arithmetic is exact and rounding is explicit', () => {
  assert.deepEqual(run(main('print(to_string(0.1d + 0.2d)); print(to_string(1.10d * 3d)); print(to_string(2.50d - 10d));')), ['0.3', '3.30', '-7.50']);
  const r = (mode, a, b) => run(main(`print(to_string(div_round(${a}d, ${b}d, 0, "${mode}")));`))[0];
  assert.equal(r('half_even', 2.5, 1), '2');
  assert.equal(r('half_even', 3.5, 1), '4');
  assert.equal(r('half_up', 2.5, 1), '3');
  assert.equal(r('half_down', 2.5, 1), '2');
  assert.equal(r('floor', -2.5, 1), '-3');
  assert.equal(r('ceil', -2.5, 1), '-2');
  assert.equal(r('down', -2.9, 1), '-2');
  assert.equal(r('up', 2.1, 1), '3');
  assert.deepEqual(run(main('print(to_string(div_round(1d, 3d, 4, "half_even")));')), ['0.3333']);
  assert.equal(trap(main('print(to_string(div_round(1d, 0d, 2, "down")));')), 'divzero');
  assert.equal(trap(main('print(to_string(div_round(1d, 3d, 2, "banana")));')), 'arith');
});

test('contracts: require, ensure, old, assert, verify', () => {
  const f = (clauses, body) => `fn f(mut x: int32) -> int32 ${clauses} { ${body} } fn main() { f(5); }`;
  assert.equal(trap(f('require x > 10', 'return x;')), 'contract');
  assert.equal(trap(f('ensure result == old(x) + 1', 'return x;')), 'contract');
  assert.equal(trap(f('ensure x == old(x)', 'x += 1; return x;')), 'contract');
  assert.equal(trap(f('ensure result == old(x) + 1', 'return x + 1;')), null);
  assert.equal(trap(main('assert 1 == 2, "nope";')), 'contract');
  assert.equal(trap(main('verify false;')), 'contract');
  assert.throws(() => run(main('assert false, "boom";')), /boom/);
});

test('struct invariants hold on construction and mutation', () => {
  const s = 'struct R { lo: int32, hi: int32, invariant lo <= hi } ';
  assert.equal(trap(s + main('let r = R { lo: 5, hi: 1 };')), 'contract');
  assert.equal(trap(s + main('var r = R { lo: 1, hi: 5 }; r.lo = 9;')), 'contract');
  assert.equal(trap(s + main('var r = R { lo: 1, hi: 5 }; r.lo = 3;')), null);
});

test('atomic blocks roll back every write when a contract fails', () => {
  const it = makeInterp('fn f(r: &mut int32) { atomic { *r = 5; assert false, "abort"; } } fn g(r: &mut int32) { atomic { *r = 7; } }');
  const cell = { v: 1n };
  const ref = { $r: { get: () => cell.v, set: (v) => { cell.v = v; } } };
  assert.throws(() => it.callByName('f', [ref]), Trap);
  assert.equal(cell.v, 1n);
  it.callByName('g', [ref]);
  assert.equal(cell.v, 7n);
});

test('atomic rollback covers every mutating Vec native', () => {
  // Each of push, pop, set, insert, remove and clear journals an undo step, so a trapped
  // atomic block puts the vector back the way it was. The js backend's vec natives record
  // the same steps (tests/conformance.test.js drives them through the emitted runtime).
  const cases = [
    ['push', 'v.push(9);', [1n, 2n]],
    ['pop', 'let x = v.pop();', [1n, 2n]],
    ['set', 'v.set(1, 9);', [1n, 2n]],
    ['insert', 'v.insert(1, 9);', [1n, 2n]],
    ['remove', 'let x = v.remove(0);', [1n, 2n]],
    ['clear', 'v.clear();', [1n, 2n]],
  ];
  for (const [name, op, before] of cases) {
    const it = makeInterp(`fn f(v: &mut Vec<int64>) { atomic { ${op} assert false, "abort"; } }`);
    const vec = { $vec: before.slice() };
    const ref = { $r: { get: () => vec, set: () => {} } };
    assert.throws(() => it.callByName('f', [ref]), Trap);
    assert.deepEqual(vec.$vec, before, `${name} is undone when the block traps`);
  }
});

test('atomic rollback covers struct fields and nested atomics', () => {
  const it = makeInterp(`struct P { a: int32, b: int32 }
    fn f(p: &mut P) { atomic { p.a = 1; atomic { p.b = 2; } assert false; } }`);
  const p = { $s: 'P', f: { a: 0n, b: 0n } };
  const ref = { $r: { get: () => p, set: () => {} } };
  assert.throws(() => it.callByName('f', [ref]), Trap);
  assert.deepEqual(p.f, { a: 0n, b: 0n });
});

test('value semantics for structs and arrays, reference semantics through &mut', () => {
  const src = `struct P { x: int32 }
    fn bump(mut p: P) -> int32 { p.x += 1; return p.x; }
    fn bump_ref(p: &mut P) { p.x += 1; }
    fn main() {
      var a = P { x: 1 };
      var b = a;
      b.x = 50;
      print(to_string(bump(a)));
      print(to_string(a.x));
      bump_ref(&mut a);
      print(to_string(a.x));
      print(to_string(b.x));
    }`;
  assert.deepEqual(run(src), ['2', '1', '2', '50']);
});

test('control flow: loops, break, continue, ranges, optionals, match guards', () => {
  assert.deepEqual(run(main(`
    var t = 0;
    for i in 0..=5 { if i == 2 { continue; } if i == 5 { break; } t += i; }
    print(to_string(t));
    var n = 0;
    while true { n += 1; if n > 3 { break; } }
    var k = 0;
    loop { k += 2; if k >= 6 { break; } }
    print(to_string(n)); print(to_string(k));
    let o: ?int32 = none;
    let p: ?int32 = 8;
    print(to_string((o ?? 1) + (p ?? 1)));
    let m = match n { 0 => "zero", x if x > 3 => "big", _ => "small" };
    print(m);
  `)), ['8', '4', '6', '9', 'big']);
});

test('tuples, nested aggregates and structural equality', () => {
  assert.deepEqual(run(main(`
    let t = (1, "a");
    print(to_string(t.0)); print(t.1);
    let a = [[1, 2], [3, 4]];
    let i: uint64 = 1;
    print(to_string(a[i][i]));
    print(to_string([1, 2] == [1, 2]));
  `)), ['1', 'a', '4', 'true']);
});

test('constants and mutual recursion', () => {
  assert.deepEqual(run(`const N: int32 = 6; fn even(n: int32) -> bool { if n == 0 { return true; } return odd(n - 1); }
    fn odd(n: int32) -> bool { if n == 0 { return false; } return even(n - 1); }
    fn main() { print(to_string(even(N))); }`), ['true']);
});

test('programs with type errors are rejected before running', () => {
  assert.throws(() => run(main('let a: int8 = 300;')), CheckFailed);
  assert.throws(() => run('fn f() {}'), /main/);
});

test('ruu test reports failures with positions', () => {
  const r = runTests('fn test_ok() { assert true; } fn test_bad() { assert 1 == 2; }');
  assert.deepEqual(r.map((x) => [x.name, x.ok]), [['test_ok', true], ['test_bad', false]]);
  assert.match(r[1].message, /1:\d+:.*assert failed/);
});

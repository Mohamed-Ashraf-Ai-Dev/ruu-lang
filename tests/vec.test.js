import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, makeInterp, Trap, CheckFailed } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const codes = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;
const trap = (src) => { try { run(src); } catch (e) { if (e instanceof Trap) return e.kind; throw e; } return null; };

test('basic operations', () => {
  assert.deepEqual(run(main(`
    var v: Vec<int32> = Vec::new();
    print(to_string(v.is_empty()));
    v.push(10); v.push(20); v.push(30);
    print(to_string(v.len()));
    print(to_string(len(v)));
    print(to_string(v[1]));
    v[1] = 25;
    v.set(2, 35);
    print(to_string(v));
    print(to_string(v.get(0)));
    print(to_string(v.get(9)));
    print(to_string(v.pop()));
    print(to_string(v.pop()));
    print(to_string(v.pop()));
    print(to_string(v.pop()));
    v.push(1); v.clear();
    print(to_string(v.is_empty()));
  `)), ['true', '3', '3', '20', '[10, 25, 35]', '10', 'none', '35', '25', '10', 'none', 'true']);
});

test('construction: from an array, inference, nesting, structs', () => {
  assert.deepEqual(run(`struct P { x: int32 }` + main(`
    let a = Vec::from([1, 2, 3]);
    let b: Vec<int64> = Vec::from([4, 5]);
    let c = Vec::from(["x", "y"]);
    var grid: Vec<Vec<int32>> = Vec::new();
    grid.push(Vec::from([1, 2]));
    grid.push(Vec::new());
    grid[1].push(9);
    let d = Vec::from([P { x: 1 }, P { x: 2 }]);
    print(to_string(a)); print(to_string(b)); print(c[1]); print(to_string(grid)); print(to_string(d[1].x));
  `)), ['[1, 2, 3]', '[4, 5]', 'y', '[[1, 2], [9]]', '2']);
});

test('iteration: for loops over vectors and references to them', () => {
  assert.deepEqual(run(main(`
    let v = Vec::from([1, 2, 3, 4]);
    var t = 0;
    for x in v { t += x; }
    for x in &v { t += x; }
    print(to_string(t));
    var w: Vec<int32> = Vec::new();
    for i in 0..5 { w.push(i * i); }
    print(to_string(w));
  `)), ['20', '[0, 1, 4, 9, 16]']);
});

test('a Vec owns its buffer: assigning it moves, &mut shares', () => {
  // Vec is not a Copy type. `var b = a;` moves the buffer into b and `a` is dead
  // afterwards; borrowing with &mut shares the one buffer. See ownership.test.js.
  assert.deepEqual(run(`
    fn add(v: &mut Vec<int32>, x: int32) { v.push(x); }
    fn count(v: &Vec<int32>) -> uint64 { return v.len(); }
    ` + main(`
    var a: Vec<int32> = Vec::new();
    add(&mut a, 1); add(&mut a, 2);
    print(to_string(a.len()));
    var b = a;
    b.push(3);
    print(to_string(b.len()));
    print(to_string(count(&b)));
  `)), ['2', '3', '3']);
});

test('equality and printing', () => {
  assert.deepEqual(run(main(`
    let a = Vec::from([1, 2]); let b = Vec::from([1, 2]); let c = Vec::from([2, 1]);
    print(to_string(a == b)); print(to_string(a == c));
  `)), ['true', 'false']);
});

test('bounds are checked at run time', () => {
  assert.equal(trap(main('let v = Vec::from([1, 2]); let i: uint64 = 2; let x = v[i];')), 'bounds');
  assert.equal(trap(main('var v = Vec::from([1, 2]); let i: uint64 = 5; v[i] = 1;')), 'bounds');
  assert.equal(trap(main('var v = Vec::from([1, 2]); v.set(2, 1);')), 'bounds');
  assert.equal(trap(main('let v: Vec<int32> = Vec::new(); let x = v[0];')), 'bounds');
});

test('type errors', () => {
  assert.deepEqual(codes(main('let v = Vec::new();')), ['E0231']);
  assert.deepEqual(codes(main('var v: Vec<int32> = Vec::new(); v.push("s");')), ['E0200']);
  assert.deepEqual(codes(main('let v: Vec<int32> = Vec::new(); v.push(1);')), ['E0300']);
  assert.deepEqual(codes(main('let v = Vec::from([1]); let i: int32 = 0; let x = v[i];')), ['E0209']);
  assert.deepEqual(codes('fn f(v: Vec) {}'), ['E0232']);
  assert.deepEqual(codes(main('let v: Vec<int32> = Vec::from(["a"]);')), ['E0200']);
  assert.deepEqual(codes(main('let v = Vec::from([1]); v.nope();')), ['E0225']);
  assert.deepEqual(codes(main('let v = Vec::from([1]); let x: string = v[0];')), ['E0200']);
  assert.deepEqual(codes(main('let v: Vec<int32> = Vec::from([1, 2], 3);')), ['E0216']);
  assert.deepEqual(codes(main('let v = Vec::missing();')), ['E0100']);
  assert.deepEqual(codes(main('let v: Vec<int32> = Vec { };')), ['E0101']);
  assert.deepEqual(codes('struct Vec {}'), ['E0102']);
  assert.deepEqual(codes(main('let a = Vec::from([1]); let b = Vec::from(["x"]); let c = a == b;')), ['E0201']);
  assert.deepEqual(codes(main('var v: Vec<int32> = Vec::new(); v[0] = "s";')), ['E0200']);
});

test('secrets inside a Vec are still protected', () => {
  assert.deepEqual(codes(main('let v = Vec::from([crypto::random_secret(4)]); print(to_string(v));')), ['E0303']);
  assert.deepEqual(codes(main('let v = Vec::from([crypto::random_secret(4)]); let w = Vec::from([crypto::random_secret(4)]); let x = v == w;')), ['E0301']);
});

test('generic functions and impls over Vec', () => {
  assert.deepEqual(run(`
    trait Total { fn total(&self) -> int32; }
    impl Total for Vec<int32> { fn total(&self) -> int32 { var t = 0; for x in self { t += x; } return t; } }
    fn first<T>(v: &Vec<T>) -> ?T { return v.get(0); }
    fn push_twice<T>(v: &mut Vec<T>, x: T) { v.push(x); v.push(x); }
    fn sum_all<S: Total>(s: &S) -> int32 { return s.total(); }
    ` + main(`
    var v: Vec<int32> = Vec::new();
    push_twice(&mut v, 4);
    print(to_string(first(&v)));
    print(to_string(v.total()));
    print(to_string(sum_all(&v)));
    let e: Vec<string> = Vec::new();
    print(to_string(first(&e)));
  `)), ['4', '8', '8', 'none']);
  assert.deepEqual(codes('impl Vec<int32> { fn len(&self) -> int32 { return 0; } }'), ['E0102']);
});

test('generic containers hold generic vectors', () => {
  assert.deepEqual(run(`
    struct Stack<T> { items: Vec<T> }
    impl<T> Stack<T> {
      fn new() -> Self { return Self { items: Vec::new() }; }
      fn push(&mut self, x: T) { self.items.push(x); }
      fn pop(&mut self) -> ?T { return self.items.pop(); }
      fn size(&self) -> uint64 { return self.items.len(); }
    }
  ` + main(`
    var s: Stack<string> = Stack::new();
    s.push("a"); s.push("b");
    print(to_string(s.size()));
    print(s.pop() ?? "none");
    print(s.pop() ?? "none");
    print(s.pop() ?? "none");
  `)), ['2', 'b', 'a', 'none']);
});

test('atomic rolls back vector mutations', () => {
  const it = makeInterp(`fn f(v: &mut Vec<int32>) {
    atomic { v.push(1); v.push(2); v.set(0, 9); let p = v.pop(); v.clear(); assert false; } }
    fn g() -> Vec<int32> { return Vec::from([7, 8]); }`);
  const v = it.callByName('g', []);
  const ref = { $r: { get: () => v, set: () => {} } };
  assert.throws(() => it.callByName('f', [ref]), Trap);
  assert.deepEqual(v.$vec, [7n, 8n]);
});

test('examples: vec', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../examples/vec.ruu', import.meta.url), 'utf8');
  assert.deepEqual(run(src), ['[2, 3, 5, 7, 11, 13, 17, 19]', '8', 'true']);
});

test('programs with vector errors do not run', () => {
  assert.throws(() => run(main('let v = Vec::new();')), CheckFailed);
});

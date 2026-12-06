import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSource } from '../compiler/semantic/checker.js';
import { loadFile } from '../compiler/interpreter/interpreter.js';

const diags = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const codes = (src) => diags(src).map((d) => d.code);
const main = (body) => `fn main() { ${body} }`;
const ok = (src) => assert.deepEqual(codes(src), []);

const BAG = 'struct Bag { items: Vec<int32>, n: int32 } ';
const VEC = 'var v: Vec<int32> = Vec::new(); v.push(1); ';

test('use after move', () => {
  const src = main(VEC + 'let w = v; print(to_string(v.len()));');
  assert.deepEqual(codes(src), ['E0700']);
  const d = diags(src)[0];
  assert.match(d.message, /'v' was moved and cannot be used here/);
  assert.equal(d.line, 1);
  assert.equal(typeof d.col, 'number');
});

test('double move', () => {
  const src = `fn take(v: Vec<int32>) -> uint64 { return v.len(); } ` + main(VEC + 'take(v); take(v);');
  assert.deepEqual(codes(src), ['E0701']);
});

test('moving a field out of a struct kills only that field', () => {
  const src = BAG + main('var b = Bag { items: Vec::new(), n: 1 }; let items = b.items; print(to_string(b.n)); print(to_string(b.items.len()));');
  assert.deepEqual(codes(src), ['E0700']);
  ok(BAG + main('var b = Bag { items: Vec::new(), n: 1 }; let items = b.items; print(to_string(b.n));'));
});

test('a value consumed in both branches of an if/else is fine; only use after the join is an error', () => {
  const EAT = 'fn eat(v: Vec<int32>) -> uint64 { return v.len(); } ';
  ok(EAT + main(VEC + 'let c = true; if c { print(to_string(eat(v))); } else { print(to_string(eat(v))); }'));
  // a move in one branch is still a move after the join
  assert.deepEqual(codes(EAT + main(VEC + 'let c = true; if c { eat(v); } print(to_string(v.len()));')), ['E0700']);
  assert.deepEqual(codes(EAT + main(VEC + 'let c = true; if c { eat(v); } else { eat(v); } print(to_string(v.len()));')), ['E0700']);
  // a branch that returns never reaches the join
  ok(EAT + main(VEC + 'let c = true; if c { eat(v); return; } print(to_string(v.len()));'));
});

test('a concurrency handle joined in both branches is fine (attacker 1, issue C)', () => {
  ok('fn sq(n: int64) -> int64 { return n * n; } ' + main(
    'let job = concurrent::spawn_int64(sq, 2); let c = true; if c { print(to_string(concurrent::join_int64(job))); } else { print(to_string(concurrent::join_int64(job))); }'));
});

test('a value consumed in every match arm is fine; only use after the join is an error', () => {
  const EAT = 'fn eat(v: Vec<int32>) -> uint64 { return v.len(); } ';
  const M = 'enum R { A, B } ';
  ok(M + EAT + main(VEC + 'let r = R::A; match r { R::A => { eat(v); } R::B => { eat(v); } }'));
  assert.deepEqual(codes(M + EAT + main(VEC + 'let r = R::A; match r { R::A => { eat(v); } R::B => {} } print(to_string(v.len()));')), ['E0700']);
});

test('moving an outer variable inside a loop is caught on the next iteration', () => {
  const EAT = 'fn eat(v: Vec<int32>) -> uint64 { return v.len(); } ';
  // while: the second iteration would move an already-moved value (attacker 1, b02)
  assert.deepEqual(codes(EAT + main(VEC + 'var i = 0; while i < 3 { eat(v); i += 1; }')), ['E0701']);
  // loop and for, same rule
  assert.deepEqual(codes(EAT + main(VEC + 'loop { eat(v); }')), ['E0701']);
  assert.deepEqual(codes(EAT + main(VEC + 'var w: Vec<Vec<int32>> = Vec::new(); w.push(v); for x in w { eat(v); }')), ['E0701']);
  // a value rebound every iteration is fine: the loop variable itself, and locals in the body
  ok(EAT + main('var w: Vec<Vec<int32>> = Vec::new(); w.push(Vec::new()); for x in w { eat(x); }'));
  ok(EAT + main(VEC + 'loop { let r = &v; print(to_string(r.len())); eat(v); v = Vec::new(); }'));
  // ...but borrowing it again before the revive is a move error on the next iteration
  assert.deepEqual(codes(EAT + main(VEC + 'loop { let r = &v; print(to_string(r.len())); v = Vec::new(); eat(v); }')), ['E0700']);
});

test('a branch that ends in break or continue does not move the value for the rest of the body', () => {
  const EAT = 'fn eat(v: Vec<int32>) -> uint64 { return v.len(); } ';
  ok(EAT + main(VEC + 'var i = 0; loop { if i > 2 { eat(v); break; } print(to_string(v.len())); i += 1; }'));
  ok(EAT + main(VEC + 'var i = 0; loop { i += 1; if i < 2 { continue; } print(to_string(v.len())); if i > 2 { eat(v); break; } }'));
  // but what the break path moved is still moved after the loop
  assert.deepEqual(codes(EAT + main(VEC + 'loop { eat(v); break; } print(to_string(v.len()));')), ['E0700']);
});

test('plain data copies, so nothing is moved', () => {
  ok(main('var a = 1; let b = a; print(to_string(a));'));
  ok('struct P { x: int32 }' + main('let p = P { x: 1 }; let q = p; print(to_string(p.x)); print(to_string(q.x));'));
});

test('assigning a moved value brings it back', () => {
  ok(`fn take(v: Vec<int32>) -> uint64 { return v.len(); } ` + main(VEC + 'take(v); v = Vec::new(); print(to_string(v.len()));'));
});

test('reading a place while it is mutably borrowed', () => {
  const src = main('var x = 1; let r = &mut x; let s = &x; print(to_string(*r)); print(to_string(*s));');
  assert.deepEqual(codes(src), ['E0702']);
});

test('two mutable borrows of the same place', () => {
  const src = main('var x = 1; let r = &mut x; let s = &mut x; *r = 2; *s = 3;');
  assert.deepEqual(codes(src), ['E0702']);
});

test('a borrow ends at the last use of the reference', () => {
  ok(main('var x = 1; let r = &mut x; *r = 2; let s = &x; print(to_string(*s));'));
  ok(main('var x = 1; { let r = &mut x; *r = 1; } let s = &x; print(to_string(*s));'));
});

test('assigning to a place that is borrowed', () => {
  const src = main('var x = 1; let r = &x; x = 2; print(to_string(*r));');
  assert.deepEqual(codes(src), ['E0705']);
});

test('moving a place that is borrowed', () => {
  const src = `fn take(v: Vec<int32>) -> uint64 { return v.len(); } ` + main(VEC + 'let r = &v; take(v); print(to_string(r.len()));');
  assert.deepEqual(codes(src), ['E0704']);
});

test('borrowing a moved place', () => {
  const src = main(VEC + 'let w = v; let r = &v; print(to_string(w.len()));');
  assert.deepEqual(codes(src), ['E0700']);
});

test('returning a reference to a local', () => {
  const d = diags('fn f() -> &int32 { let x = 1; return &x; }');
  assert.deepEqual(d.map((x) => x.code), ['E0703']);
  assert.match(d[0].message, /local 'x'/);
  assert.equal(d[0].line, 1);
  ok('fn f(x: &int32) -> &int32 { return x; }');
  ok('fn f(x: &int32) -> &int32 { return &*x; }');
});

test('returning a reference to a struct field of a local', () => {
  const src = 'struct P { x: int32 } fn f() -> &int32 { let p = P { x: 1 }; return &p.x; }';
  assert.deepEqual(codes(src), ['E0703']);
});

test('a temporary borrow ends with the statement', () => {
  ok(`fn bump(v: &mut Vec<int32>) { v.push(1); } fn look(v: &Vec<int32>) -> uint64 { return v.len(); } ` +
    main(VEC + 'bump(&mut v); bump(&mut v); print(to_string(look(&v)));'));
});

test('moves inside a branch are visible after it', () => {
  const src = `fn take(v: Vec<int32>) -> uint64 { return v.len(); } ` +
    main(VEC + 'if true { take(v); } print(to_string(v.len()));');
  assert.deepEqual(codes(src), ['E0700']);
});

test('moves inside a loop body do not escape the loop', () => {
  ok(`fn take(v: Vec<int32>) -> uint64 { return v.len(); } ` +
    main('var total: uint64 = 0; for i in 0..2 { var w: Vec<int32> = Vec::new(); w.push(1); total += take(w); } print(to_string(total));'));
});

test('formatting builtins read, so they never consume their argument', () => {
  ok(BAG + main('let b = Bag { items: Vec::new(), n: 1 }; print(to_string(b)); print(to_string(b.n));'));
});

test('the diagnostic names the file when one is known', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-own-'));
  const entry = join(dir, 'main.ruu');
  writeFileSync(entry, 'fn main() {\n  var v: Vec<int32> = Vec::new();\n  let w = v;\n  print(to_string(v.len()));\n}\n');
  const r = loadFile(entry);
  const d = r.diagnostics.find((x) => x.code === 'E0700');
  assert.equal(d.file, entry);
  assert.equal(d.line, 4);
  assert.equal(d.col, 19);
  rmSync(dir, { recursive: true, force: true });
});

test('ownership errors in an imported module point at that module', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-own2-'));
  writeFileSync(join(dir, 'lib.ruu'), 'pub fn f() -> uint64 {\n  var v: Vec<int32> = Vec::new();\n  let w = v;\n  return v.len();\n}\n');
  writeFileSync(join(dir, 'main.ruu'), 'import lib;\nfn main() { print(to_string(lib::f())); }\n');
  const r = loadFile(join(dir, 'main.ruu'));
  const d = r.diagnostics.find((x) => x.code === 'E0700');
  assert.match(d.file, /lib\.ruu$/);
  assert.equal(d.line, 4);
  rmSync(dir, { recursive: true, force: true });
});

test('a program that only borrows cleanly has no ownership findings', () => {
  ok(`
    struct Acc { n: int32 }
    impl Acc { fn add(&mut self, k: int32) { self.n += k; } fn get(&self) -> int32 { return self.n; } }
    fn bump(a: &mut Acc) { a.add(1); }
    fn main() {
      var a = Acc { n: 0 };
      bump(&mut a);
      let r = &a;
      print(to_string(r.get()));
      bump(&mut a);
    }
  `);
});

test('a Vec element reference conflicts with a reallocation while it is live', () => {
  const src = main(VEC + 'let r = &v[0]; v.push(2); print(to_string(*r));');
  assert.deepEqual(codes(src), ['E0705']);
});

test('a Vec element reference whose last use precedes the push is fine', () => {
  ok(main(VEC + 'let r = &v[0]; print(to_string(*r)); v.push(2); print(to_string(v[1]));'));
});

test('element writes and reads without a live reference are fine', () => {
  ok(main(VEC + 'v.push(2); v[1] = 9; let a = v[0] + v[1]; print(to_string(a));'));
});

test('a mutable element borrow conflicts with a whole-Vec borrow and vice versa', () => {
  assert.deepEqual(codes(main(VEC + 'let r = &mut v[0]; let s = &v; print(to_string(*r + s[0]));')), ['E0702']);
  assert.deepEqual(codes(main(VEC + 'let s = &v; v[0] = 4; print(to_string(s[0]));')), ['E0705']);
});

test('a stored returned reference keeps the borrowed place alive', () => {
  const P = 'fn pick(a: &int32) -> &int32 { return a; } fn rd(x: &int32) -> int32 { return *x; } ';
  // let binding, then a write in a branch while the reference is live
  assert.deepEqual(codes(P + main('var x = 1; let k = pick(&x); if rd(k) > 0 { x = 2; } print(to_string(*k));')), ['E0705']);
  // assignment into an existing binding inside a condition block
  assert.deepEqual(codes(P + main('var x = 1; var y = 2; var k: &int32 = &y; if { k = pick(&x); true } { x = 2; } print(to_string(*k));')), ['E0705']);
  // a borrow of the same place in the condition does not shorten the stored one
  assert.deepEqual(codes(P + main('var x = 1; let k = pick(&x); if rd(&x) > 0 { x = 2; print(to_string(*k)); }')), ['E0705']);
  // the borrow ends at the reference's last use, so a later write is fine
  ok(P + main('var x = 1; let k = pick(&x); print(to_string(*k)); x = 2; print(to_string(x));'));
  // a chained call keeps the borrow alive through each step
  assert.deepEqual(codes(P + main('var x = 1; let k = pick(pick(&x)); x = 2; print(to_string(*k));')), ['E0705']);
});

test('a borrow stored in a tuple keeps the borrowed place alive', () => {
  const R = 'fn rd(x: &int32) -> int32 { return *x; } ';
  assert.deepEqual(codes(R + main('var x = 1; let p = (&x, 2); if rd(p.0) > 0 { x = 4; } print(to_string(*p.0));')), ['E0705']);
  // the borrow ends at the tuple's last use, so a later write is fine
  ok(R + main('var x = 1; let p = (&x, 2); print(to_string(*p.0)); x = 4; print(to_string(x));'));
});

test('a borrow ends with the block that declared it', () => {
  // A binding the block never uses again has no last use, and its borrow used to look live to the
  // end of the enclosing block: `{ let r = &x; } x = 2;` was refused. Nothing outside the block can
  // name r, so nothing outside can read through the borrow.
  ok(main('var x = 1; { let r = &x; } x = 2; print(to_string(x));'));
  ok(main('var x = 1; { let r = &mut x; *r = 3; } x = 2; print(to_string(x));'));
  // A borrow that leaves through the block's own value is handed to whatever binds that value.
  assert.deepEqual(codes(main('var x = 1; let y = { let r = &x; r }; x = 2; print(to_string(*y));')), ['E0705']);
  ok(main('var x = 1; let y = { let r = &x; r }; print(to_string(*y));'));
});

test('a borrow that leaves a loop body through break ends with the body', () => {
  ok(main('var x = 1; var i = 0; while i < 3 { let r = &x; i = i + 1; if i > 1 { break; } } x = 2; print(to_string(x));'));
  // a borrow owned by an outer binding still reaches the loop exit
  assert.deepEqual(codes(main('var x = 1; var i = 0; let r = &x; while i < 3 { i = i + 1; if i > 1 { break; } } x = 2; print(to_string(*r));')), ['E0705']);
});

test('an element read out of its container is a copy, not a move', () => {
  const VV = 'var v: Vec<Vec<int32>> = Vec::new(); v.push(Vec::new()); ';
  // `let w = v[0]` reads the element out of a container that keeps it, so the binding gets its own
  // buffer: both backends copy it all the way down, and tests/vec_element_copy.test.js runs the
  // program that proves it (write through the copy, read the container, same numbers on interpreter
  // and llvm). The element is never moved out, so nothing here is E0704.
  ok(main(VV + 'let w = v[0]; print(to_string(w.len()));'));
  ok(main('var a: [Vec<int32>; 2] = [Vec::new(), Vec::new()]; let w = a[0]; print(to_string(w.len()));'));
  // a Copy element is a plain read
  ok(main('var n: Vec<int32> = Vec::new(); n.push(1); let w = n[0]; print(to_string(w));'));
  // reading, borrowing and writing in place are untouched
  ok(main(VV + 'v[0].push(7); print(to_string(v[0].len())); let r = &v[0]; print(to_string(r.len())); v[0] = Vec::new();'));
  // taking an element out is what remove is for
  ok(main(VV + 'let w = v.remove(0); print(to_string(w.len()));'));
  // the get accessor hands out a copy too, so the same rule covers both spellings
  ok(main(VV + 'let w: ?Vec<int32> = v.get(0); print(to_string(w?.len()));'));
});

test('a write into a value that was moved away is the error, not the later read', () => {
  const B = 'struct Bag { items: Vec<int32>, n: int32 } ';
  const M = 'var b = Bag { items: Vec::new(), n: 1 }; let w = b; ';
  assert.deepEqual(codes(B + main(M + 'b.n = 2; print(to_string(w.n));')), ['E0700']);
  assert.deepEqual(codes(B + main(M + 'b.n += 1; print(to_string(w.n));')), ['E0700']);
  // a moved field can be put back, and a moved value can be assigned whole: that is how a value
  // that was moved out comes back
  ok(B + main('var b = Bag { items: Vec::new(), n: 1 }; let w = b.items; b.items = Vec::new(); print(to_string(b.items.len()));'));
  ok(B + main(M + 'b = Bag { items: Vec::new(), n: 2 }; print(to_string(b.n));'));
});

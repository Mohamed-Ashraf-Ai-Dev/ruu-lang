import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Conformance between the interpreter and the js backend: same stdout bytes, same exit
// code, same trap message, same line:col. Every case here was a real difference once.
const dir = mkdtempSync(join(tmpdir(), 'ruu-conf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function compare(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  const out = join(dir, `b${Math.random().toString(36).slice(2)}`);
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', p, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  const at = (t) => String(t).split('\n').filter((l) => /runtime error/.test(l)).map((l) => l.replace(/^.*?([^/\\]+:\d+:\d+:)/, '$1'))[0] ?? null;
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  assert.equal(at(js.stderr), at(interp.stderr), 'trap position and message');
  return { interp, js };
}

test('a struct copy is a copy, not an alias', () => {
  const { js } = compare(`struct P { x: int32 }
fn main() { var p = P { x: 1 }; let q = p; p.x = 10; print(to_string(q.x)); }`);
  assert.equal(js.stdout, '1\n');
});

test('an array copy is a copy, not an alias', () => {
  const { js } = compare(`fn main() { var a = [1, 2, 3]; let b = a; a[0] = 9; print(to_string(b[0])); }`);
  assert.equal(js.stdout, '1\n');
});

test('assignment copies too', () => {
  const { js } = compare(`struct P { x: int32 }
fn main() { var p = P { x: 1 }; var q = P { x: 2 }; q = p; p.x = 7; print(to_string(q.x)); }`);
  assert.equal(js.stdout, '1\n');
});

test('arrays compare by value', () => {
  const { js } = compare('fn main() { print(to_string([1, 2] == [1, 2])); print(to_string([1, 2] == [1, 3])); }');
  assert.equal(js.stdout, 'true\nfalse\n');
});

test('a Vec index out of range traps with the interpreter message and position', () => {
  const { js } = compare(`fn main() {
  var v: Vec<int32> = Vec::new();
  v.push(1);
  let i: uint64 = 5;
  print(to_string(v[i]));
}`);
  assert.equal(js.status, 1);
  assert.match(js.stderr, /:5:\d+: runtime error \[bounds\] index 5 out of bounds for length 1/);
});

test('Vec::set out of range traps with the interpreter message and position', () => {
  const { js } = compare(`fn main() {
  var v: Vec<int32> = Vec::new();
  v.push(1);
  v.set(3, 9);
  print(to_string(v[0]));
}`);
  assert.match(js.stderr, /:4:\d+: runtime error \[bounds\] index 3 out of bounds for length 1/);
});

test('a failed assert says what the interpreter says', () => {
  const { js } = compare('fn main() { assert 1 > 2; print("no"); }');
  assert.match(js.stderr, /runtime error \[contract\] assert failed: condition is false/);
});

test('an assert with a message carries it', () => {
  const { js } = compare('fn main() { assert 1 > 2, "one is not above two"; }');
  assert.match(js.stderr, /assert failed: one is not above two/);
});

test('overflow reports the same message and column on a compound assignment', () => {
  const { js } = compare('fn main() { var x: uint8 = 255; x += 1; print(to_string(x)); }');
  assert.match(js.stderr, /runtime error \[overflow\] integer overflow: 256 does not fit in uint8/);
});

test('writes inside an atomic block stand when the block ends normally', () => {
  const { js } = compare(`struct Box { n: int64 }
fn touch(b: &mut Box) { b.n = 99; }
fn main() {
  var b = Box { n: 1 };
  atomic { b.n = 5; }
  print(to_string(b.n));
  atomic { touch(&mut b); }
  print(to_string(b.n));
}`);
  assert.equal(js.stdout, '5\n99\n');
});

test('a trap inside an atomic block reports the interpreter position and message', () => {
  const { js } = compare(`struct Box { n: int64 }
fn main() {
  var b = Box { n: 1 };
  atomic {
    b.n = 7;
    assert false, "abort";
  }
  print(to_string(b.n));
}`);
  assert.equal(js.status, 1);
  assert.match(js.stderr, /:6:5: runtime error \[contract\] assert failed: abort/);
  assert.equal(js.stdout, '');
});

test('a return inside an atomic block leaves the function with its writes kept', () => {
  const { js } = compare(`fn f() -> int64 {
  var n: int64 = 1;
  atomic { n = 7; return n; }
  return 0;
}
fn main() { print(to_string(f())); }`);
  assert.equal(js.stdout, '7\n');
});

test('a return inside an unsafe block leaves the function, not a wrapper', () => {
  const { js } = compare(`fn f() -> int64 {
  unsafe { return 5; }
  7
}
fn main() { print(to_string(f())); }`);
  assert.equal(js.stdout, '5\n');
});

test('an atomic block undoes its writes when the block traps', async () => {
  const R = await import('../compiler/backend/runtime.js');
  let n = 1n;
  const place = { get: () => n, set: (v) => { n = v; } };
  const saved = R.beginAtomic();
  R.jset(place, 7n);
  assert.equal(n, 7n, 'the write lands while the block runs');
  R.abortAtomic(saved);
  assert.equal(n, 1n, 'the trap puts it back');

  const outer = R.beginAtomic();
  const inner = R.beginAtomic();
  R.jset(place, 9n);
  R.commitAtomic(inner);
  assert.equal(n, 9n, 'a committed inner block keeps its write');
  R.abortAtomic(outer);
  assert.equal(n, 1n, 'the enclosing block can still undo it');
});

test('an atomic block undoes vec mutations, like the interpreter does', async () => {
  const R = await import('../compiler/backend/runtime.js');
  const items = (v) => R.deref(v).$vec;
  // Every mutating Vec native journals an undo step: push, pop, set, insert, remove, clear.
  for (const [name, mutate, before, after] of [
    ['push', (v) => R.vec_push(v, 9n), [1n, 2n], [1n, 2n, 9n]],
    ['pop', (v) => R.vec_pop(v), [1n, 2n], [1n]],
    ['set', (v) => R.vec_set(v, 1n, 9n), [1n, 2n], [1n, 9n]],
    ['insert', (v) => R.vec_insert(v, 1n, 9n), [1n, 2n], [1n, 9n, 2n]],
    ['remove', (v) => R.vec_remove(v, 0n), [1n, 2n], [2n]],
    ['clear', (v) => R.vec_clear(v), [1n, 2n], []],
  ]) {
    const v = R.vec_from(before);
    const saved = R.beginAtomic();
    mutate(v);
    assert.deepEqual(items(v), after, `${name} lands while the block runs`);
    R.abortAtomic(saved);
    assert.deepEqual(items(v), before, `${name} is undone when the block traps`);
    const kept = R.beginAtomic();
    mutate(v);
    R.commitAtomic(kept);
    assert.deepEqual(items(v), after, `${name} stands when the block commits`);
  }
  // A nested block's vec writes roll back with the outer one after the inner commits.
  const nested = R.vec_from([1n]);
  const outer = R.beginAtomic();
  const inner = R.beginAtomic();
  R.vec_push(nested, 2n);
  R.commitAtomic(inner);
  R.abortAtomic(outer);
  assert.deepEqual(items(nested), [1n], 'a committed inner block is still undone with the outer');
  // A function called from the block journals nothing of its own (jenter/jexit), so its
  // vec writes stand even when the caller's block aborts; the interpreter rules the same.
  const called = R.vec_from([1n]);
  const s = R.beginAtomic();
  const held = R.jenter();
  R.vec_push(called, 2n);
  R.jexit(held);
  R.abortAtomic(s);
  assert.deepEqual(items(called), [1n, 2n], 'a called function keeps its own writes');
});

test('every pattern shape matches the same way on both backends', () => {
  const { js } = compare(`enum E { A, B(int32), C(int32, string) }
fn lit(n: int32) -> string {
  match n {
    0 => { return "zero"; }
    2..5 => { return "few"; }
    6..=8 => { return "six to eight"; }
    _ => { return "many"; }
  }
}
fn tup(p: (int32, bool)) -> string {
  match p {
    (0, true) => { return "origin"; }
    (_, true) => { return "on axis"; }
    (x, false) => { return "off " + to_string(x); }
    _ => { return "?"; }
  }
}
fn orpat(s: string) -> string {
  match s {
    "a" | "b" => { return "ab"; }
    _ => { return "other"; }
  }
}
fn nested(e: E) -> string {
  match e {
    E::B(7) => { return "seven"; }
    E::C(1, "x") => { return "one-x"; }
    _ => { return "no"; }
  }
}
fn main() {
  print(lit(0) + " " + lit(3) + " " + lit(7) + " " + lit(9));
  print(tup((0, true)) + " " + tup((5, true)) + " " + tup((5, false)));
  print(orpat("a") + " " + orpat("c"));
  print(nested(E::B(7)) + " " + nested(E::C(1, "x")) + " " + nested(E::A));
}`);
  assert.equal(js.stdout, 'zero few six to eight many\norigin on axis off 5\nab other\nseven one-x no\n');
});

test('a block-bodied arm followed by a parenthesised pattern parses', () => {
  const { js } = compare(`fn tup(p: (int32, bool)) -> string {
  match p {
    (0, true) => { return "origin"; }
    (_, true) => { return "on axis"; }
    _ => { return "?"; }
  }
}
fn main() { print(tup((0, true)) + tup((1, true))); }`);
  assert.equal(js.stdout, 'originon axis\n');
});

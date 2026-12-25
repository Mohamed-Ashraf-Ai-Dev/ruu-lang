// Parameter defaults: `fn greet(name: string, greeting: string = "ahlan")` may be called with the
// last argument left out, and the omitted parameter takes the declared value.
//
// This is the sibling of a struct field default and it uses the same rule for the same reason: the
// default is a CONSTANT LITERAL the declaration supplies, so it is copied into the call and no heap
// block is involved - a string default is a pointer into read-only data, so the caller owns nothing
// extra and the callee frees nothing. A default that is not a literal is refused by name (E0239)
// rather than given an evaluation order.
//
// WHERE IT IS FILLED, and why: at the call site, by the checker. That is where the argument list is,
// and the alternative - filling at the callee's entry - would mean a fill inside four backends for a
// value that is identical either way. The proof that no backend needs to know is that the same
// program answers the same on all four.
//
// Named arguments are NOT part of this file; they are the next increment. A call that names a
// parameter is still a type error today, and the parser/checker split for it is written down in the
// parent's plan rather than half-implemented here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { interp, built, tmp, clean, RUU, ROOT } from './_fourway.js';

const dirs = [];
const write = (src, name = 'main.ruu') => {
  const d = tmp();
  dirs.push(d);
  const f = join(d, name);
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

const everyBackend = (src) => {
  const file = write(src);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  const answers = { interpreter: i.out };
  const d = tmp();
  dirs.push(d);
  for (const be of ['js', 'llvm', 'wasm']) {
    const b = built(file, be, d);
    assert.ok(!b.buildFailed, `${be} refused the program: ${b.err}`);
    assert.equal(b.status, 0, `${be} exited ${b.status}: ${b.err}`);
    answers[be] = b.out;
  }
  return answers;
};

const agree = (src, expected) => {
  for (const [be, out] of Object.entries(everyBackend(src))) assert.equal(out, expected, `${be} printed something else`);
};

const diagnostics = (src) => {
  const r = spawnSync(process.execPath, [RUU, 'check', write(src)], { encoding: 'utf8', cwd: ROOT });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('an omitted defaulted argument takes the declared value, on every backend', () => {
  agree(`
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }
fn main() { print(greet("mona")); print(greet("mona", "sabah")); }
`, 'ahlan mona\nsabah mona\n');
});

test('every kind of literal works as a default: string, bool, float64, int32, and a leading minus', () => {
  agree(`
fn opt(name: string = "x", flag: bool = true, ratio: float64 = 0.5, n: int32 = -1) -> string {
  return name + " " + to_string(flag) + " " + to_string(ratio) + " " + to_string(n);
}
fn main() { print(opt()); print(opt("y", false, 1.5, 7)); }
`, 'x true 0.5 -1\ny false 1.5 7\n');
});

test('a default fills only the arguments the call leaves out', () => {
  agree(`
fn f(a: int64, b: int64 = 2, c: int64 = 3) -> int64 { return a * 100 + b * 10 + c; }
fn main() { print(to_string(f(1))); print(to_string(f(1, 9))); print(to_string(f(1, 9, 8))); }
`, '123\n193\n198\n');
});

test('a default is evaluated nowhere: two calls each get the declared value', () => {
  agree(`
fn d(s: string = "d") -> string { return s + s; }
fn main() { print(d() + d()); }
`, 'dddd\n');
});

test('omitting an argument that has no default is still the arity error', () => {
  const { code, out } = diagnostics(`
fn g(a: int64) -> int64 { return a; }
fn main() { print(to_string(g())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0216\]/, out);
  assert.match(out, /expected 1 argument\(s\), found 0/, out);
});

test('a default that is not a constant literal is refused by name', () => {
  const { code, out } = diagnostics(`
fn h() -> int64 { return 5; }
fn k(a: int64 = h()) -> int64 { return a; }
fn main() { print(to_string(k())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0239\]/, out);
  assert.match(out, /default for parameter 'a' of 'k'/, out);
});

test('a default of the wrong type is refused at the declaration', () => {
  const { code, out } = diagnostics(`
fn t(a: int64 = "x") -> int64 { return a; }
fn main() { print(to_string(t())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0200\]/, out);
});

// A default on a TRAIT method is the one case where a default can be written twice: the trait
// declares it and the implementation declares it again. Only one of the two can apply, and which
// one applies depends on the caller - a call through `&dyn Trait` has the trait's declaration in
// hand and a call through the concrete type has the implementation's. Two different values would
// be two programs behind one name, so they are refused where both are visible (E0243). This is the
// same rule the trait's parameter NAMES follow (E0242), one field over.
test('a trait method and its implementation may declare the same default, and both call paths agree', () => {
  agree(`
trait T { fn f(&self, n: int64 = 5) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, n: int64 = 5) -> int64 { return n; } }
fn call(g: &dyn T) -> int64 { return g.f(); }
fn main() { let s = S { t: 1 }; print(to_string(s.f())); print(to_string(call(&s))); }
`, '5\n5\n');
});

test('a default the trait declares and the implementation leaves out is refused by name', () => {
  const { code, out } = diagnostics(`
trait T { fn f(&self, n: int64 = 5) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, n: int64) -> int64 { return n; } }
fn call(g: &dyn T) -> int64 { return g.f(); }
fn main() { let s = S { t: 1 }; print(to_string(call(&s))); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0243\]/, out);
  assert.match(out, /method 'f' declares no default for parameter 2/, out);
  assert.match(out, /trait 'T' gives it 5/, out);
});

test('two different defaults for one method are refused, naming both values', () => {
  const { code, out } = diagnostics(`
trait T { fn f(&self, n: int64 = 5) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, n: int64 = 9) -> int64 { return n; } }
fn main() { let s = S { t: 1 }; print(to_string(s.f())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0243\]/, out);
  assert.match(out, /a default of 9 here but 5 in trait 'T'/, out);
});

test('a default the implementation adds where the trait declares none is refused too', () => {
  const { code, out } = diagnostics(`
trait T { fn f(&self, n: int64) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, n: int64 = 9) -> int64 { return n; } }
fn main() { let s = S { t: 1 }; print(to_string(s.f())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0243\]/, out);
  assert.match(out, /a default of 9, but trait 'T' declares none/, out);
});

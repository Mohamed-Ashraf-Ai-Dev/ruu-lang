// `borrowed` across a trait boundary: the fourth thing a trait method and its implementation can
// disagree about, after the signature, the parameter names and the defaults.
//
// It is the only one of the four where a disagreement is wrong in just ONE direction, and the
// reason is what a caller holding `&dyn Trait` is entitled to believe. The trait's declaration is
// what that caller reads: `borrowed s: string` there is a promise that the method does not keep the
// argument, so the caller may free it as soon as the call returns. An implementation that takes the
// same parameter by value may keep it - E0708 is the rule that polices that inside the body - so a
// call that looked safe through the trait would not be. That direction is refused (E0244).
//
// The other direction cannot go wrong: a trait that says nothing about keeping the argument
// promises the caller nothing, so an implementation that adds `borrowed` keeps LESS than the caller
// was prepared to give up. That is allowed, and it is tested here so the asymmetry is a decision in
// the tree rather than an accident of which check was written first.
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

test('a trait and an implementation that both say borrowed are accepted, on every backend', () => {
  agree(`
trait T { fn f(&self, borrowed s: string) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, borrowed s: string) -> int64 { return len(s) as int64; } }
fn call(g: &dyn T) -> int64 { return g.f("ab"); }
fn main() { let s = S { t: 1 }; print(to_string(s.f("ab"))); print(to_string(call(&s))); }
`, '2\n2\n');
});

test('an implementation may say borrowed where the trait does not: it keeps less than the promise', () => {
  agree(`
trait T { fn f(&self, s: string) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, borrowed s: string) -> int64 { return len(s) as int64; } }
fn call(g: &dyn T) -> int64 { return g.f("ab"); }
fn main() { let s = S { t: 1 }; print(to_string(s.f("ab"))); print(to_string(call(&s))); }
`, '2\n2\n');
});

test('an implementation that drops the trait\'s borrowed is refused, naming both declarations', () => {
  const { code, out } = diagnostics(`
trait T { fn f(&self, borrowed s: string) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, s: string) -> int64 { return len(s) as int64; } }
fn call(g: &dyn T) -> int64 { return g.f("ab"); }
fn main() { let s = S { t: 1 }; print(to_string(call(&s))); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0244\]/, out);
  assert.match(out, /takes parameter 2 as 'borrowed' in trait 'T' but by value here/, out);
  assert.match(out, /a caller that holds the trait may free the argument as soon as the call returns/, out);
});

test('the trait\'s borrowed still binds the implementation\'s body', () => {
  // The modifier is not decoration on either side: an implementation that declares `borrowed` and
  // then keeps the argument is refused by the same rule a free function is.
  const { code, out } = diagnostics(`
struct Keeper { pub s: string }
trait T { fn f(&self, borrowed s: string) -> Keeper; }
struct S { pub t: int64 }
impl T for S { fn f(&self, borrowed s: string) -> Keeper { return Keeper { s: s }; } }
fn main() { let s = S { t: 1 }; let k = s.f("ab"); print(k.s); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0708\]/, out);
});

// Named arguments: a call may name the parameter it is filling, `greet(name = "mona")`, in any
// order, mixed with positional arguments as long as the positional ones come first.
//
// The parser resolves nothing: it has no signature to resolve against, so `ident '=' expr` in an
// argument list becomes a NamedArg node unconditionally. The CHECKER matches the names against the
// callee's parameters and rewrites the call into a positional one before it types anything, which is
// the same place parameter defaults are filled and for the same reason - no backend learns that the
// feature exists, and the proof is that all four answer the same.
//
// The refusals are the other half of the feature, and each names the word rather than the shape:
// a name that is not a parameter gets the nearest parameter (E0240), a name given twice or a
// positional argument after a named one is E0241. A name that is a VARIABLE in scope is answered by
// naming the parentheses instead (`f((x = 1))`), because there the writer meant an assignment and a
// parameter suggestion would send them to the wrong fix.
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

test('a named argument fills its parameter wherever it appears in the list', () => {
  agree(`
fn greet(name: string, greeting: string) -> string { return greeting + " " + name; }
fn main() { print(greet(greeting = "ahlan", name = "mona")); print(greet("mona", greeting = "sabah")); }
`, 'ahlan mona\nsabah mona\n');
});

test('a named argument and a filled default work in the same call', () => {
  agree(`
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }
fn main() { print(greet(name = "mona")); print(greet(greeting = "sabah", name = "mona")); }
`, 'ahlan mona\nsabah mona\n');
});

test('a named argument reaches a method, on a struct and through a trait object', () => {
  agree(`
trait Greeter { fn greet(&self, name: string) -> string; }
struct English { pub tag: string }
impl Greeter for English { fn greet(&self, name: string) -> string { return "hello " + name; } }
fn welcome(g: &dyn Greeter) -> string { return g.greet(name = "world"); }
fn main() { let e = English { tag: "x" }; print(welcome(&e)); print(e.greet(name = "there")); }
`, 'hello world\nhello there\n');
});

test('a named argument on a builtin that has no parameter names is refused, not silently accepted', () => {
  const { code, out } = diagnostics(`
fn main() { print(print = 1); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0240\]/, out);
});

test('a name that is not a parameter gets the nearest one', () => {
  const { code, out } = diagnostics(`
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }
fn main() { print(greet(greting = "mona")); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0240\]/, out);
  assert.match(out, /'greting' is not a parameter of this function/, out);
  assert.match(out, /did you mean 'greeting'\?/, out);
});

test('the same parameter given twice is refused by name', () => {
  const { code, out } = diagnostics(`
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }
fn main() { print(greet(name = "a", name = "b")); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0241\]/, out);
  assert.match(out, /'name' is given twice/, out);
});

test('a positional argument after a named one is refused, and says which order works', () => {
  const { code, out } = diagnostics(`
fn greet(name: string, greeting: string = "ahlan") -> string { return greeting + " " + name; }
fn main() { print(greet(name = "a", "b")); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0241\]/, out);
  assert.match(out, /positional argument cannot follow a named one/, out);
});

test('an assignment in an argument position is answered by naming the parentheses', () => {
  const { code, out } = diagnostics(`
fn f(n: int64) -> int64 { return n; }
fn main() { let x = 3; print(to_string(f(x = 4))); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0240\]/, out);
  assert.match(out, /named argument is not an assignment/, out);
  assert.match(out, /f\(\(x = \.\.\.\)\)/, out);
});

test('a name that is not a parameter of a METHOD names the method', () => {
  const { code, out } = diagnostics(`
trait Greeter { fn greet(&self, name: string) -> string; }
struct E { pub t: string }
impl Greeter for E { fn greet(&self, name: string) -> string { return "hi " + name; } }
fn welcome(g: &dyn Greeter) -> string { return g.greet(nm = "world"); }
fn main() { let e = E { t: "x" }; print(welcome(&e)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0240\]/, out);
  assert.match(out, /'nm' is not a parameter of method 'greet'/, out);
});

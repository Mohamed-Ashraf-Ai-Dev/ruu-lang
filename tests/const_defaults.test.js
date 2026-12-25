// A default may name a constant: `struct Account { balance: int64 = ZERO }`, `fn f(limit: int64 =
// MAX_LIMIT)`. A constant IS a literal once substituted, so this is the one relaxation that keeps
// the rule the whole default feature rests on: a default is a value a DECLARATION supplies,
// evaluated nowhere, owning no block. The call-site fill copies it, no backend learns anything, and
// the leak instruments still measure zero allocations per call.
//
// Two design decisions are pinned here rather than left to the code:
//   - the constant may be declared AFTER the declaration that names it. A default is the one place
//     where one declaration supplies a value that another reads, and declaration order there would
//     be a trap; the constants are collected before any signature is resolved.
//   - one substitution, no chain. A constant whose own value is another constant's name is refused
//     by name, because the property that makes the substitution safe is that there is nothing left
//     to evaluate at the call site.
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

test('a field default and a parameter default may name a constant, on every backend', () => {
  agree(`
const ZERO: int64 = 0;
const GREETING: string = "ahlan";
struct Account { pub owner: string, pub balance: int64 = ZERO }
fn greet(who: string, greeting: string = GREETING) -> string { return greeting + " " + who; }
fn main() {
  let a = Account { owner: "mona" };
  print(to_string(a.balance));
  print(greet("mona"));
}
`, '0\nahlan mona\n');
});

test('the constant may be declared after the declaration that names it', () => {
  agree(`
struct S { pub n: int64 = LATER }
fn f(x: int64 = ALSO_LATER) -> int64 { return x; }
const LATER: int64 = 7;
const ALSO_LATER: int64 = 9;
fn main() { let s = S {}; print(to_string(s.n)); print(to_string(f())); }
`, '7\n9\n');
});

test('a constant named in a trait default and the same value written in the impl are one default', () => {
  agree(`
const FIVE: int64 = 5;
trait T { fn f(&self, n: int64 = FIVE) -> int64; }
struct S { pub t: int64 }
impl T for S { fn f(&self, n: int64 = 5) -> int64 { return n; } }
fn call(g: &dyn T) -> int64 { return g.f(); }
fn main() { let s = S { t: 1 }; print(to_string(s.f())); print(to_string(call(&s))); }
`, '5\n5\n');
});

test('a constant whose value is another constant\'s name is refused: one substitution, no chain', () => {
  const { code, out } = diagnostics(`
const A: int64 = 1;
const B: int64 = A;
struct S { pub n: int64 = B }
fn main() { let s = S {}; print(to_string(s.n)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0237\]/, out);
  assert.match(out, /or the name of a constant whose value is one/, out);
});

test('a constant whose value is a struct is refused, and so is an unknown name', () => {
  for (const src of [`
struct Point { pub x: int64 }
const ORIGIN: Point = Point { x: 0 };
struct S { pub p: Point = ORIGIN }
fn main() { let s = S {}; print(to_string(s.p.x)); }
`, `
struct S { pub n: int64 = MISSING }
fn main() { let s = S {}; print(to_string(s.n)); }
`]) {
    const { code, out } = diagnostics(src);
    assert.notEqual(code, 0);
    assert.match(out, /error\[E0237\]/, out);
  }
});

test('a constant of the wrong type is the ordinary type error', () => {
  const { code, out } = diagnostics(`
const NAME: string = "x";
struct S { pub n: int64 = NAME }
fn main() { let s = S {}; print(to_string(s.n)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0200\]/, out);
});

test('a parameter default naming a chained constant is refused by the same rule', () => {
  const { code, out } = diagnostics(`
const A: int64 = 1;
const B: int64 = A;
fn f(n: int64 = B) -> int64 { return n; }
fn main() { print(to_string(f())); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0239\]/, out);
});

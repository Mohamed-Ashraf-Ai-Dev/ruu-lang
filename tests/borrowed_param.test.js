// `borrowed` on a parameter: the callee may read the argument and may not keep it.
//
// The keyword is not new to the language - an extern "C" result already says `owned` or `borrowed`
// to answer who frees a returned buffer - and this is the same question asked of an argument: does
// this function take the string, or only look at it? Before this, a signature could not say, and
// every leak row about a callee keeping a caller's string was the compiler guessing.
//
// What the checker enforces, and the only thing it enforces: the four places a value is kept -
// returning it, a struct literal field, an assignment into a field or element, and the function's
// tail expression - are refused with E0708, naming the parameter and the position. Reading,
// comparing, taking a length and passing it to another borrowed parameter are all allowed.
//
// What it does NOT do, stated here because a test is where the boundary is easiest to check: it
// does not track a borrowed value through a call into a function that keeps it, and it does not
// lend a move type (a Vec or a struct that holds one) - that needs a rule saying the caller cannot
// free it during the call, which the language does not have, so it is refused by name (E0709)
// rather than accepted and quietly wrong.
//
// The cases that matter most here are the refusals: each one goes red if the refusal is removed,
// because the program it refuses would then compile. That is the shape the feature has to have -
// a promise the compiler keeps, not a word in a signature.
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

const refuses = (src, code, ...patterns) => {
  const { code: status, out } = diagnostics(src);
  assert.notEqual(status, 0, `the program was accepted; it should be refused:\n${src}`);
  assert.match(out, new RegExp(`error\\[${code}\\]`), out);
  for (const p of patterns) assert.match(out, p, out);
};

// ---- what the modifier is for: an API that says it only looks ---------------------------------

test('a borrowed parameter can be read, passed on and measured, on every backend', () => {
  agree(`
fn takes(borrowed s: string) -> int64 { return len(s) as int64; }
fn outer(borrowed t: string) -> int64 { return takes(t) + (len(t) as int64); }
fn main() { print(to_string(outer("abc"))); }
`, '6\n');
});

test('the caller keeps the value and can still use it after the call', () => {
  // This is the claim the modifier makes to a caller: passing it does not give it up.
  agree(`
fn measure(borrowed s: string) -> int64 { return len(s) as int64; }
fn main() {
  let s = "hi" + "there";
  let n = measure(s);
  print(to_string(n) + " " + s + " " + to_string(len(s) as int64));
}
`, '7 hithere 7\n');
});

test('a parameter may still be named borrowed; the modifier needs a name after it', () => {
  agree(`
fn f(borrowed: string) -> int64 { return len(borrowed) as int64; }
fn main() { print(to_string(f("xy"))); }
`, '2\n');
});

test('borrowed works in an impl method and a trait method signature', () => {
  agree(`
struct Meter { pub n: int64 }
impl Meter {
  fn add(&self, borrowed s: string) -> int64 { return self.n + (len(s) as int64); }
}
fn main() { let m = Meter { n: 10 }; print(to_string(m.add("abc"))); }
`, '13\n');
});

// ---- what it refuses: keeping the value --------------------------------------------------------

test('storing a borrowed parameter in a struct literal is refused, and the message names both', () => {
  refuses(`
struct Box { pub s: string }
fn keep(borrowed s: string) -> Box { return Box { s: s }; }
fn main() { let b = keep("hi"); print(b.s); }
`, 'E0708', /'s' is a borrowed parameter/, /stored in a field of 'Box'/);
});

test('returning a borrowed parameter is refused', () => {
  refuses(`
fn give(borrowed s: string) -> string { return s; }
fn main() { print(give("hi")); }
`, 'E0708', /cannot be returned/);
});

test('a tail expression that is the borrowed parameter is refused', () => {
  refuses(`
fn give(borrowed s: string) -> string { s }
fn main() { print(give("hi")); }
`, 'E0708', /cannot be returned/);
});

test('assigning a borrowed parameter into a field is refused', () => {
  refuses(`
struct Box { pub s: string }
fn put(borrowed s: string, mut b: Box) { b.s = s; }
fn main() { let b = Box { s: "a" }; put("hi", b); print(b.s); }
`, 'E0708', /stored in a field or an element/);
});

test('assigning a borrowed parameter into an element is refused', () => {
  refuses(`
fn put(borrowed s: string, mut xs: [string; 2]) { xs[0] = s; }
fn main() { var xs: [string; 2] = ["a", "b"]; put("hi", xs); print(xs[0]); }
`, 'E0708', /stored in a field or an element/);
});

// ---- what it refuses: spellings that cannot mean it -------------------------------------------

test('borrowed and mut together are refused', () => {
  refuses(`
fn w(borrowed mut s: string) -> int64 { return len(s) as int64; }
fn main() { print(to_string(w("hi"))); }
`, 'E0709', /borrowed and 'mut'/, /drop 'mut'/);
});

test('borrowed on a move type is refused by name, and the refusal says what to write instead', () => {
  refuses(`
fn v(borrowed xs: Vec<int64>) -> int64 { return collections::len(&xs) as int64; }
fn main() { let a: Vec<int64> = Vec::new(); print(to_string(v(a))); }
`, 'E0709', /is a move type/, /&Vec<int64>/);
});

test('borrowed on an extern parameter is refused, because there it says who owns a result', () => {
  refuses(`
extern "C" fn cfun(borrowed s: string) -> int64;
fn main() { print("x"); }
`, 'E0709', /cannot be borrowed/);
});

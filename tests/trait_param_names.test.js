// A trait method and the implementation of it must agree about PARAMETER NAMES, not only types.
//
// Why this exists before named arguments do: `checker.js` compared a trait's method signature to an
// implementation's by parameter count and type, so `trait Greeter { fn greet(&self, name: string) }`
// with `impl Greeter for English { fn greet(&self, who: string) }` was accepted. That is harmless
// while every call is positional. The moment a call can name a parameter it stops being harmless: a
// caller holding `&dyn Trait` writes `name`, dispatch lands in a method whose parameter is `who`,
// and the call type-checks either way - a silent wrong action rather than a diagnostic.
//
// So the comparison is stricter from now on, and it is stricter in a way that is correct today:
// E0242 names the method, both names and which side each came from. The refusal is at the impl,
// where both sides are visible.
//
// The rest of the signature comparison is untouched: a different type is still E0221, and a method
// the trait does not declare is still E0222.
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

const TRAIT = `
trait Greeter { fn greet(&self, name: string) -> string; }
struct English { pub tag: string }
`;

test('a parameter name that differs between the trait and the impl is refused, naming both', () => {
  const { code, out } = diagnostics(`${TRAIT}
impl Greeter for English {
  fn greet(&self, who: string) -> string { return "hello " + who; }
}
fn main() { let e = English { tag: "x" }; print(e.greet("a")); }
`);
  assert.notEqual(code, 0, 'the mismatch was accepted');
  assert.match(out, /error\[E0242\]/, out);
  assert.match(out, /'name' in trait 'Greeter'/, out);
  assert.match(out, /'who' in this implementation/, out);
  assert.match(out, /method 'greet'/, out);
});

test('the same names compile and dispatch, on every backend', () => {
  agree(`${TRAIT}
impl Greeter for English {
  fn greet(&self, name: string) -> string { return "hello " + name; }
}
fn main() { let e = English { tag: "x" }; print(e.greet("a")); }
`, 'hello a\n');
});

test('a trait object call is checked against the trait and still works', () => {
  // The shape the name rule exists for: the caller only ever sees `&dyn Greeter`.
  agree(`${TRAIT}
impl Greeter for English {
  fn greet(&self, name: string) -> string { return "hello " + name; }
}
fn welcome(g: &dyn Greeter) -> string { return g.greet("world"); }
fn main() { let e = English { tag: "x" }; print(welcome(&e)); }
`, 'hello world\n');
});

test('a different type is still E0221, not the name rule', () => {
  const { code, out } = diagnostics(`${TRAIT}
impl Greeter for English {
  fn greet(&self, name: int64) -> string { return "x"; }
}
fn main() { let e = English { tag: "x" }; print("y"); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0221\]/, out);
  assert.doesNotMatch(out, /E0242/, out);
});

test('a method the trait does not declare is still E0222', () => {
  const { code, out } = diagnostics(`${TRAIT}
impl Greeter for English {
  fn greet(&self, name: string) -> string { return "hello " + name; }
  fn shout(&self) -> string { return "HEY"; }
}
fn main() { let e = English { tag: "x" }; print("y"); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0222\]/, out);
});

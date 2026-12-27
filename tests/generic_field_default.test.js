// A FIELD OF A GENERIC STRUCT MAY HAVE A DEFAULT WHEN ITS TYPE NAMES NO TYPE PARAMETER.
//
// `struct Pair<T> { x: T, n: int32 = 1 }` declares n's type at the declaration; nothing about n
// waits for T. The rule used to refuse EVERY field of EVERY generic struct with one sentence whose
// reason - "a generic declaration's field types are only known once it is instantiated" - is true
// only of a field whose type names a parameter. The fix narrows the condition to the fields the
// reason actually covers; it does not special-case int32.
//
// What the refusal still covers, and must: `struct P<T> { x: T = none }`. There is genuinely no
// type to check that default against until P is instantiated, so it stays E0238 with the same
// sentence. That is the first control, and it is the one that makes the narrowing safe to believe.
//
// The other controls are the defaults that already worked: a non-generic struct field default, and
// an override in the literal winning over the default. A rule that changes a context that already
// worked is a regression with a green test in front of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';

const dirs = [];
const write = (src) => {
  const d = tmp();
  dirs.push(d);
  const f = join(d, 'main.ruu');
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

const everyBackend = (src) => {
  const file = write(src);
  const i = interp(file);
  assert.equal(i.status, 0, `interpreter: ${i.err}`);
  const answers = { interpreter: i.out };
  for (const backend of ['js', 'llvm', 'wasm']) {
    const d = tmp();
    dirs.push(d);
    const r = built(file, backend, d);
    assert.equal(r.status, 0, `${backend}: ${r.err}`);
    answers[backend] = r.out;
  }
  for (const [name, out] of Object.entries(answers)) {
    assert.equal(out, answers.interpreter, `${name} disagrees with the interpreter`);
  }
  return answers.interpreter;
};

const lines = (out) => out.trim().split('\n').map((l) => l.trim());

// THE PROGRAM THIS EXISTS FOR: a generic container with a field whose type is fixed. It is the
// shape a person writes without thinking about generics at all - a capacity, a count, a label.
test('a generic struct field whose type names no parameter takes its default, on all four backends', () => {
  const out = everyBackend(`struct Pair<T> {
  x: T,
  n: int32 = 1,
  tag: string = "pair",
}
fn main() {
  let p: Pair<int32> = Pair { x: 3 };
  print(to_string(p.x) + " " + to_string(p.n) + " " + p.tag);
}
`);
  assert.deepEqual(lines(out), ['3 1 pair']);
});

test('the default is the same value in every instantiation, and an override still wins', () => {
  const out = everyBackend(`struct Pair<T> {
  x: T,
  n: int32 = 1,
}
fn main() {
  let a: Pair<int32> = Pair { x: 3 };
  let b: Pair<string> = Pair { x: "s" };
  let c: Pair<int32> = Pair { x: 4, n: 7 };
  print(to_string(a.n) + " " + to_string(b.n) + " " + to_string(c.n));
}
`);
  assert.deepEqual(lines(out), ['1 1 7']);
});

// A fixed OPTIONAL type is the interesting second case: `?int32` is not a scalar and not a
// parameter, so it is the field that shows the rule is about "names no parameter" rather than about
// which types are easy.
test('a fixed optional field of a generic struct may default to none', () => {
  const out = everyBackend(`struct Slot<T> {
  x: T,
  spare: ?int32 = none,
}
fn main() {
  let s: Slot<int32> = Slot { x: 1 };
  match s.spare {
    none => { print("none"); }
    some(v) => { print(to_string(v)); }
  }
}
`);
  assert.deepEqual(lines(out), ['none']);
});

// THE FIRST CONTROL: a field whose type names a parameter is still refused, with the same sentence.
test('control: a field whose type names a parameter is still refused with the same sentence', () => {
  const file = write(`struct P<T> {
  x: T = none,
  n: int32,
}
fn main() { let p: P<int32> = P { n: 2 }; print(to_string(p.n)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0, 'a field typed by the parameter has no type to check a default against');
  assert.match(r.err, /E0238/);
  assert.match(r.err, /field 'x' of generic struct 'P' cannot have a default value: the field's type names a type parameter, so the value the declaration supplies would have to be a different one for each instantiation/);
});

// The narrowing must reach the REAL rule rather than replace it: a fixed Vec field is a fixed type,
// so it gets past E0238 - and then the literal rule refuses it, for a generic struct exactly as for
// an ordinary one, because `Vec::new()` is not a constant literal.
test('a fixed Vec field of a generic struct is refused by the literal rule, not by the generic one', () => {
  const file = write(`struct Box<T> {
  x: T,
  v: Vec<int32> = Vec::new(),
}
fn main() { let b: Box<int32> = Box { x: 1 }; print(to_string(b.v.len() as int32)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0);
  assert.match(r.err, /E0237/);
  assert.doesNotMatch(r.err, /E0238/, 'a fixed type is no longer refused for being generic');
});

// THE OTHER CONTROLS: what already worked keeps working.
test('control: a non-generic struct field default still works and still overrides', () => {
  const out = everyBackend(`struct S { a: int32 = 5, b: string = "x" }
fn main() {
  let s = S { };
  let t = S { a: 9 };
  print(to_string(s.a) + s.b + " " + to_string(t.a) + t.b);
}
`);
  assert.deepEqual(lines(out), ['5x 9x']);
});

test('control: a generic struct with no defaults at all is untouched', () => {
  const out = everyBackend(`struct P<T> { x: T }
fn main() {
  let p: P<int32> = P { x: 3 };
  print(to_string(p.x));
}
`);
  assert.deepEqual(lines(out), ['3']);
});

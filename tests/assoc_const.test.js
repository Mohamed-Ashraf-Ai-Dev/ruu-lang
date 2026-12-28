// A TYPE CAN CARRY A NAMED CONSTANT: `impl Counter { const START: int32 = 3; }`, read as
// `Counter::START`.
//
// The declaration surface a person reaches for is a constant that belongs to a type - a start value,
// a limit, a name - and today there is nowhere to put one: a module-level `const` is the only place,
// so the name has to carry the type in its own spelling (`COUNTER_START`), and an impl block refuses
// the declaration outright ("expected 'fn', found 'const'").
//
// The rule is the one struct field defaults already follow, for the same reason: the value must be a
// constant literal, so it names nothing, it cannot resolve a name in the wrong module, and there is
// no evaluation order to define. A value that is an expression is refused by name (E0244) rather
// than given one.
//
// WHERE IT IS RESOLVED, and why: in the checker, at the reference. `Counter::START` is replaced by
// the declared literal before any backend sees it, which is the same place and the same trick a
// field default uses - so no backend needs to know that associated constants exist, and the proof is
// that the same program answers the same on all four.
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

test('a type carries a constant, and a program reads it, on all four backends', () => {
  const out = everyBackend(`struct Counter { n: int32 }
impl Counter {
  const START: int32 = 3;
  const NAME: string = "count";
  const ON: bool = true;
}
fn main() {
  print(to_string(Counter::START) + " " + Counter::NAME + " " + to_string(Counter::ON));
}
`);
  assert.deepEqual(lines(out), ['3 count true']);
});

test('a constant is an ordinary value: it adds, and it decides a condition', () => {
  const out = everyBackend(`struct Counter { n: int32 }
impl Counter {
  const START: int32 = 3;
  const LIMIT: int32 = 10;
}
fn main() {
  let a: int32 = Counter::START + 1;
  var seen: int32 = 0;
  if a < Counter::LIMIT { seen = 1; }
  print(to_string(a) + " " + to_string(seen));
}
`);
  assert.deepEqual(lines(out), ['4 1']);
});

test('a constant of a fixed optional type may be none', () => {
  const out = everyBackend(`struct Counter { n: int32 }
impl Counter {
  const SPARE: ?int32 = none;
}
fn main() {
  match Counter::SPARE {
    none => { print("none"); }
    some(v) => { print(to_string(v)); }
  }
}
`);
  assert.deepEqual(lines(out), ['none']);
});

// CONTROL: the value rule is the real rule, not the absence of one. An expression is refused by
// name, and the sentence says what a constant is.
test('control: a value that is not a constant literal is refused by name', () => {
  const file = write(`struct Counter { n: int32 }
impl Counter {
  const START: int32 = 1 + 2;
}
fn main() { print(to_string(Counter::START)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0, 'a computed value is not a constant literal');
  assert.match(r.err, /E0244/);
  assert.match(r.err, /constant literal/);
});

// CONTROL: a name the type does not declare is still an error, and it names the type.
test('control: an undeclared associated name is refused and names the type', () => {
  const file = write(`struct Counter { n: int32 }
impl Counter { const START: int32 = 3; }
fn main() { print(to_string(Counter::MISSING)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0);
  assert.match(r.err, /E0100/);
  assert.match(r.err, /'Counter'/);
});

// CONTROL: a duplicate is a duplicate, the same way a duplicate method is.
test('control: the same constant declared twice is refused', () => {
  const file = write(`struct Counter { n: int32 }
impl Counter { const START: int32 = 3; }
impl Counter { const START: int32 = 4; }
fn main() { print(to_string(Counter::START)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0);
  assert.match(r.err, /E0102/);
  assert.match(r.err, /START/);
});

// TWO CONSTANTS ON ONE GENERIC IMPL, ONE ALLOWED AND ONE REFUSED, side by side. A constant whose own
// type names no parameter is the same value for every instance, so it belongs to the type and is read
// without type arguments: `Box::CAP`. A constant whose type names a parameter has no value until the
// type is instantiated, so it is refused by name - the same narrowing a field default gets, and for
// the same reason.
test('a constant whose type names no parameter lives on the generic type and is read as Box::CAP', () => {
  const out = everyBackend(`struct Box<T> { x: T }
impl<T> Box<T> { const CAP: int32 = 4; const LABEL: string = "box"; }
fn main() {
  let b: Box<int32> = Box { x: 1 };
  print(to_string(b.x) + " " + to_string(Box::CAP) + " " + Box::LABEL);
}
`);
  assert.deepEqual(lines(out), ['1 4 box']);
});

test('a constant whose type names the parameter is still refused, and the refusal names it', () => {
  const file = write(`struct Box<T> { x: T }
impl<T> Box<T> { const ZERO: T = none; }
fn main() { let b: Box<int32> = Box { x: 1 }; print(to_string(b.x)); }
`);
  const r = interp(file);
  assert.notEqual(r.status, 0, 'a constant typed by the parameter has no value until instantiation');
  assert.match(r.err, /E0246/);
  assert.match(r.err, /'ZERO'/);
});

// CONTROL: associated functions and methods are untouched - a constant is an addition, not a
// replacement for the table they live in.
test('control: an associated function still works beside a constant', () => {
  const out = everyBackend(`struct Counter { n: int32 }
impl Counter {
  const START: int32 = 3;
  fn make() -> Counter { return Counter { n: Counter::START }; }
}
fn main() { print(to_string(Counter::make().n)); }
`);
  assert.deepEqual(lines(out), ['3']);
});

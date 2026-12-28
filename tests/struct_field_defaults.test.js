// Struct field defaults: a field declared `name: T = literal` may be omitted from a struct
// literal, and the omitted field holds the declared value. A field with no default must still be
// named (E0215). The default is a declaration-side constant: E0237 refuses anything that is not a
// literal, and E0238 refuses a default on a field whose TYPE names a type parameter. A field whose
// type names no parameter (`n: int32`) may carry one even inside a generic struct, because its
// value does not depend on the instantiation - that is the rule, and it is narrower than the one
// this file used to pin.
//
// The four things this file exists to prove, in the order the design was agreed:
//   1. omitting a defaulted field compiles and the field holds the declared value, on all four
//      backends, with the same bytes out of each;
//   2. omitting a field that has no default is still E0215, and the message still names the field;
//   3. a named field is never replaced by its default, including when the named value equals the
//      default - so the value is checked by a side effect, not by comparing two equal numbers;
//   4. the fill happens where the literal is written, not where the field is declared: a default is
//      usable from another module, and a private field's default is not a visibility question.
//
// The leak and double-free instruments for this feature are in tests/leak_struct_defaults.test.js,
// because a block count needs a loop and a shim, and this file is about what the program answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { interp, built, tmp, clean, RUU, ROOT } from './_fourway.js';
import { parse } from '../compiler/parser/parser.js';
import { check } from '../compiler/semantic/checker.js';

const dirs = [];
const write = (src, name = 'main.ruu', dir = tmp()) => {
  if (!dirs.includes(dir)) dirs.push(dir);
  const f = join(dir, name);
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

// One program, four answers: the interpreter is the oracle and the three builds must match it byte
// for byte. A backend that refuses instead of answering is a failure here, not a skip, because the
// claim being made is that all four agree.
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
  const answers = everyBackend(src);
  for (const [be, out] of Object.entries(answers)) assert.equal(out, expected, `${be} printed something else`);
  return answers;
};

const diagnostics = (src) => {
  const r = spawnSync(process.execPath, [RUU, 'check', write(src)], { encoding: 'utf8', cwd: ROOT });
  return { code: r.status, out: r.stdout + r.stderr };
};

// ---- gate 1: an omitted defaulted field compiles and holds the declared value ----------------

test('an omitted defaulted field holds the declared value, on every backend', () => {
  agree(`
struct Canvas {
  pub w: int32,
  pub fx0: int32 = 0,
  pub fg: int32 = 1973790,
  pub name: string = "canvas",
  pub on: bool = false,
  pub ratio: float64 = 0.5,
  pub tint: int32 = -1,
}

fn main() {
  let a = Canvas { w: 5 };
  print(to_string(a.w) + " " + to_string(a.fx0) + " " + to_string(a.fg) + " " + a.name + " "
    + to_string(a.on) + " " + to_string(a.ratio) + " " + to_string(a.tint));
}
`, '5 0 1973790 canvas false 0.5 -1\n');
});

test('a default of none fills an optional field', () => {
  agree(`
struct Holder { pub label: ?string = none }

fn main() {
  let h = Holder { };
  match h.label {
    some(s) => print("some " + s),
    none => print("none"),
  }
}
`, 'none\n');
});

test('a literal that names some defaulted fields fills only the rest', () => {
  agree(`
struct Canvas { pub w: int32, pub fg: int32 = 1973790, pub name: string = "canvas" }

fn main() {
  let b = Canvas { w: 7, fg: 9 };
  print(to_string(b.w) + " " + to_string(b.fg) + " " + b.name);
}
`, '7 9 canvas\n');
});

test('an omitted field is filled with a copy, not with the declaration node itself', () => {
  // Two literals that both omit the field: each must get its own node, or the second literal's
  // typing would rewrite the first one's.
  const src = `
struct S { pub s: string = "d" }
fn main() {
  let a = S { };
  let b = S { };
  print(a.s + b.s);
}
`;
  agree(src, 'dd\n');
});

test('an invariant is checked against the value the default supplies', () => {
  const src = `
struct Acc { pub n: int32 = -1, invariant n >= 0 }
fn main() { let a = Acc { }; print("built " + to_string(a.n)); }
`;
  const file = write(src);
  const r = interp(file);
  assert.notEqual(r.status, 0, 'a default that breaks the invariant must trap at the literal');
  assert.match(r.err, /invariant of 'Acc' violated/);
  assert.doesNotMatch(r.out, /built/);
});

// ---- gate 2: a field with no default must still be named -------------------------------------

test('omitting a field with no default is still E0215, and the message names the field', () => {
  const { code, out } = diagnostics(`
struct P { pub x: int32, pub y: int32 = 0 }
fn main() { let p = P { }; print(to_string(p.x)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0215\]/);
  assert.match(out, /missing field\(s\) in 'P': x/);
  assert.doesNotMatch(out, /missing field\(s\) in 'P': y/);
});

// ---- gate 3: a named field is never replaced by its default ----------------------------------

test('a named field keeps its own value, and its expression still runs', () => {
  // The named value equals the default, so the value alone cannot tell a fill that overwrote it
  // from one that did not. The side effect can: if the default replaced the expression, nothing
  // would print "named".
  agree(`
struct S { pub n: int32 = 5 }
fn five() -> int32 { print("named"); return 5; }

fn main() {
  let s = S { n: five() };
  print("n=" + to_string(s.n));
}
`, 'named\nn=5\n');
});

test('a named field that differs from the default keeps its value', () => {
  agree(`
struct S { pub n: int32 = 5, pub s: string = "d" }
fn main() {
  let s = S { n: 7, s: "z" };
  print(to_string(s.n) + s.s);
}
`, '7z\n');
});

test('the literal node keeps the named field and marks only the filled ones', () => {
  const program = parse(`
struct S { pub a: int32 = 1, pub b: int32 }
fn main() { let s = S { b: 2 }; print(to_string(s.a + s.b)); }
`);
  const errors = check(program).diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(errors, []);
  const find = (n) => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const x of n) { const f = find(x); if (f) return f; } return null; }
    if (n.type === 'StructLit') return n;
    for (const v of Object.values(n)) { const f = find(v); if (f) return f; }
    return null;
  };
  const lit = find(program);
  assert.ok(lit, 'the program has a struct literal');
  const b = lit.fields.find((f) => f.name === 'b');
  const a = lit.fields.find((f) => f.name === 'a');
  assert.equal(b.fromDefault, undefined, 'the named field is the one the source wrote');
  assert.equal(b.value.type, 'IntLit');
  assert.equal(a.fromDefault, true, 'the omitted field is the filled one');
  assert.equal(a.value.type, 'IntLit');
  assert.notEqual(a.value, b.value, 'each field has its own node');
});

// ---- gate 4: the value comes from the declaration, wherever the literal is -------------------

test('a default declared in another module fills a literal written here', () => {
  const d = tmp();
  dirs.push(d);
  write(`pub struct Box { pub s: string = "mod", pub n: int32 = 4, hidden: int32 = 9 }`, 'boxmod.ruu', d);
  const main = write(`
import boxmod;

fn main() {
  let b = boxmod::Box { };
  print(b.s + to_string(b.n));
}
`, 'main.ruu', d);
  const r = interp(main);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'mod4\n');
});

test('a private field with a default does not make its literal unbuildable elsewhere', () => {
  // The fill supplies the declaration's own value, so the module that may not write the field is
  // not the module that chose it.
  const d = tmp();
  dirs.push(d);
  write(`pub struct Box { pub n: int32 = 4, hidden: int32 = 9 }`, 'boxmod.ruu', d);
  const main = write(`
import boxmod;

fn main() {
  let b = boxmod::Box { n: 1 };
  print(to_string(b.n));
}
`, 'main.ruu', d);
  const r = interp(main);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '1\n');
});

test('naming a private field from another module is still refused', () => {
  const d = tmp();
  dirs.push(d);
  write(`pub struct Box { pub n: int32 = 4, hidden: int32 = 9 }`, 'boxmod.ruu', d);
  const main = write(`
import boxmod;

fn main() {
  let b = boxmod::Box { hidden: 1 };
  print(to_string(b.n));
}
`, 'main.ruu', d);
  const r = spawnSync(process.execPath, [RUU, 'check', main], { encoding: 'utf8', cwd: ROOT });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /E0404/);
});

// ---- what a default may and may not be -------------------------------------------------------

test('a default that is not a constant literal is refused by name', () => {
  const { code, out } = diagnostics(`
fn five() -> int32 { return 5; }
struct Q { pub x: int32 = five() }
fn main() { let q = Q { }; print(to_string(q.x)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0237\]/);
  assert.match(out, /field 'x' of 'Q'/);
});

test('a default of the wrong type is refused at the declaration', () => {
  const { code, out } = diagnostics(`
struct S { pub n: int32 = "x" }
fn main() { let s = S { }; print(to_string(s.n)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0200\]/);
});

// THE RULE CHANGED HERE, so the assertion changed with it and not to make anything pass. A default
// used to be refused on ANY field of a generic struct. It is now refused only where it cannot be a
// single value: a field whose type names a type parameter, because the value would have to differ per
// instantiation. A field whose type names no parameter has one value for every instantiation, so it
// may carry a default - and the tests below are the halves of that sentence.
//
// ONE SHAPE OF PARAMETER-NAMING FIELD IS STILL A SINGLE VALUE: an optional. `?T = none` is the same
// `none` for every instantiation of T, so the declaration supplies it on its own; a bare `T = 0` is
// not, because the value would have to be a different one for each T. That is why the refusal below
// stays and the case after it does not.
test('a generic struct may default a field whose type names no parameter, and the default is used', () => {
  agree(`
struct G<T> { pub x: T, pub n: int32 = 0 }
fn main() { let g: G<int32> = G { x: 1 }; print(to_string(g.x)); print(to_string(g.n)); }
`, '1\n0\n');
});

test('a default on a field whose type names the parameter is refused, and the refusal names the field', () => {
  const { code, out } = diagnostics(`
struct P<T> { pub x: T = 0 }
fn main() { let p: P<int32> = P { }; print(to_string(p.x)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0238\]/);
  assert.match(out, /field 'x' of generic struct 'P'/);
});

// THE SAME VALUE ON TWO TYPES, ONE ALLOWED AND ONE REFUSED, side by side so that the rule reads as
// what it is. `none` is the same value for every instantiation of T, so an OPTIONAL field can carry
// it - that is an ordinary linked list or tree node. A bare `T` is not an optional, and `none` fits
// `?X` for every X and fits no bare `T` at all, so the same value on that type is still refused. A
// reader who saw only the allowed case would think the blanket rule had been relaxed; these two show
// it narrowed to the one shape where the declaration can supply the value itself.
test('none on an optional field that names the parameter is allowed, and the default is used', () => {
  agree(`
struct Node<T> { pub value: T, pub next: ?Node<T> = none }
fn main() {
  let n: Node<int32> = Node { value: 1 };
  match n.next {
    none => { print("none"); }
    some(v) => { print(to_string(v.value)); }
  }
}
`, 'none\n');
});

test('the same none on a bare parameter field is refused, because it fits no bare T', () => {
  const { code, out } = diagnostics(`
struct P<T> { pub x: T = none }
fn main() { let p: P<int32> = P { }; print(to_string(p.x)); }
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0238\]/);
  assert.match(out, /field 'x' of generic struct 'P'/);
  assert.match(out, /the field's type names a type parameter/);
});

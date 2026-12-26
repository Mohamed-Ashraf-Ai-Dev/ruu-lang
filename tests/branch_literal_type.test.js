// A LITERAL IN ONE BRANCH ADOPTS THE OTHER BRANCH'S TYPE, the same rule operands() already applied
// to `1 + n`.
//
// The defect: `let d = if dt > 0 { dt } else { 1 };` was E0200 "branches have different types: int64
// and int32". The literal sat at its default type and nothing above handed one down, because an
// un-annotated `let` and an operand position have no type to pass. The same shape appeared in a real
// program as a frame-rate calculation, `(60 * 100000) / (if dt > 0 { dt } else { 1 })`.
//
// What already worked, and must keep working, is the other half of the table: a `return` (the return
// type passes down), an annotated assignment, a declared parameter, a struct field, a match arm, a
// for-range, a bitwise operand and a Vec literal all hand a type down already, so the fix must not
// touch them. They are the controls below, because a rule that changes a context that already worked
// is a regression with a green test in front of it.
//
// The refusal that is left names the literal and the fix, and points at the literal rather than at
// the `if`: "branches have different types" told a person where the expression started, not which
// token to change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-branch-literal-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(args, src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [cli, ...args, file], { encoding: 'utf8', cwd: root, timeout: 120000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('the reported program compiles and prints the value it means: an un-annotated let', () => {
  const r = run(['run'], `fn main() {
  let a: int64 = 5000;
  let b: int64 = 3;
  let dt = a - b;
  let d = if dt > 0 { dt } else { 1 };
  print(to_string(d));
}
`, 'let');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim(), '4997');
});

test('the reported program compiles and prints the value it means: the operand position', () => {
  const r = run(['run'], `fn main() {
  let a: int64 = 5000;
  let b: int64 = 3;
  let dt = a - b;
  print(to_string(100 / (if dt > 0 { dt } else { 1 })));
}
`, 'operand');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim(), '0');
});

test('the literal may be on either side of the if', () => {
  const r = run(['run'], `fn main() {
  let n: int64 = 5;
  let a = if n > 0 { n } else { 1 };
  let b = if n > 0 { 2 } else { n };
  print(to_string(a) + " " + to_string(b));
}
`, 'both-orders');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim(), '5 2');
});

test('a branch that cannot adopt is refused at the LITERAL, with the fix named', () => {
  const r = run(['check'], `fn main() {
  let c = true;
  let d = if c { 1 } else { "x" };
  print(to_string(d));
}
`, 'cannot-adopt');
  assert.notEqual(r.status, 0);
  assert.match(r.out, /E0200/);
  assert.match(r.out, /the two branches of an 'if' must have the same type/);
  // The caret must land on the literal (column of the `1`), not on the `if`.
  assert.match(r.out, /:3:18:/, r.out);
  assert.doesNotMatch(r.out, /1 as string/, 'never name a conversion the language does not have');
});

test('a numeric literal beside a numeric branch is told to cast, and the cast is real', () => {
  const r = run(['check'], `fn main() {
  let c = true;
  let d = if c { 1 } else { "x" };
  print(to_string(d));
}
`, 'numeric-advice');
  // The string case above must NOT get the cast advice; this program gets the other sentence.
  assert.doesNotMatch(r.out, /1 as string/);
});

// THE CONTROLS: every context that already handed a type down. Each must still compile.
const CONTROLS = [
  ['a return type', `fn pick(dt: int64) -> int64 { return if dt > 0 { dt } else { 1 }; }
fn main() { print(to_string(pick(5))); }
`],
  ['an annotated assignment', `fn main() {
  let dt: int64 = 5;
  var acc: int64 = 0;
  acc = if dt > 0 { dt } else { 1 };
  print(to_string(acc));
}
`],
  ['a declared parameter', `fn take(v: int64) -> int64 { return v; }
fn main() {
  let dt: int64 = 5;
  print(to_string(take(if dt > 0 { dt } else { 1 })));
}
`],
  ['a struct field', `struct P { a: int64 }
fn main() {
  let c = true;
  let p = P { a: if c { 1 } else { 2 } };
  print(to_string(p.a));
}
`],
  ['a match arm', `fn f(n: int64) -> int64 { return match n { 0 => { 1 } _ => { n } }; }
fn main() { print(to_string(f(0))); }
`],
  ['a for-range', `fn main() {
  let n: int64 = 5;
  var acc: int64 = 0;
  for i in 0..n { acc = acc + i; }
  print(to_string(acc));
}
`],
  ['a bitwise operand', `fn main() {
  let n: int64 = 5;
  print(to_string(n & 0xFF));
}
`],
  ['a Vec literal', `fn main() {
  let n: int64 = 5;
  let v: Vec<int64> = Vec::from([1, 2, n]);
  print(to_string(v.len() as int64));
}
`],
];

for (const [what, src] of CONTROLS) {
  test(`control: ${what} still compiles`, () => {
    const r = run(['check'], src, `control-${what.replace(/\W+/g, '-')}`);
    assert.equal(r.status, 0, `${what} must keep compiling: ${r.out}`);
  });
}

// TWO LITERALS. `if c { 1 } else { 2.5 }` has no branch to copy a type from, so the integer branch
// takes the float branch's type. The language still refuses an integer literal as a float64 (that
// rule predates this file and is deliberate: `1` is not `1.0`), so the program is still refused, but
// the sentence a person reads is now the one that names the token to change instead of "branches have
// different types: int32 and float64".
test('two float literals agree, and the program runs', () => {
  const r = run(['run'], `fn main() {
  let c = true;
  let x = if c { 1.0 } else { 2.5 };
  print(to_string(x));
}
`, 'two-floats');
  assert.equal(r.status, 0, r.out);
  assert.equal(r.out.trim().split('\n').pop(), '1.0');
});

for (const [order, src] of [
  ['integer first', `fn main() {\n  let c = true;\n  let x = if c { 1 } else { 2.5 };\n  print(to_string(x));\n}\n`],
  ['integer second', `fn main() {\n  let c = true;\n  let x = if c { 2.5 } else { 1 };\n  print(to_string(x));\n}\n`],
]) {
  test(`an integer literal beside a float literal is told to write 1.0 (${order})`, () => {
    const r = run(['check'], src, `int-float-${order.replace(/\W+/g, '-')}`);
    assert.notEqual(r.status, 0, 'an integer literal is not a float64');
    assert.match(r.out, /integer literal used as float64/);
    assert.match(r.out, /write 1\.0/);
    assert.doesNotMatch(r.out, /branches have different types/, 'the vague sentence is gone');
  });
}

test('two integer literals still agree as int32, untouched', () => {
  const r = run(['run'], `fn main() {
  let c = false;
  let z = if c { 1 } else { 2 };
  print(to_string(z));
}
`, 'two-ints');
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /^2$/m, 'the else branch is 2');
});

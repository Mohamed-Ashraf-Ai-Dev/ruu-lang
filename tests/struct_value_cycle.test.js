// A STRUCT STORED BY VALUE CANNOT CONTAIN ITSELF, AND NOTHING CHECKED IT.
//
// resolveSignature resolves a field's type by asking only whether the name exists, so both
// `struct Node { next: Node }` and the mutual pair `struct A { b: B } struct B { a: A }` checked
// clean - an infinite-size type, accepted. Nothing can be constructed today, which is why it has not
// bitten: it bites the first time a backend is asked for a size, or a default or derive path
// appears. A type with no size should not be a type the checker accepts.
//
// The walk follows only the BY-VALUE edges - a field of the struct's own type, or a tuple or fixed
// array of one. `?T`, `Vec<T>`, `&T` and `Result` are the legal breaks, each storing its payload
// behind a pointer, and so is any monomorphised instance the checker builds per use. The controls
// below are those breaks, and they have to keep compiling: a rule that refuses them has over-reached
// and the diagnostic would be about a program that is fine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-struct-cycle-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function check(src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [cli, 'check', file], { encoding: 'utf8', cwd: root });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const REFUSED = [
  ['a struct holding itself', `struct Node { next: Node }
fn main() { print("x"); }
`, 'Node -> Node'],
  ['the mutual pair', `struct A { b: B }
struct B { a: A }
fn main() { print("x"); }
`, 'A -> B -> A'],
  ['a cycle of three', `struct A { b: B }
struct B { c: C }
struct C { a: A }
fn main() { print("x"); }
`, 'A -> B -> C -> A'],
  ['a fixed array of itself', `struct P { xs: [P; 2] }
fn main() { print("x"); }
`, 'P -> P'],
  ['a tuple holding itself', `struct T { pair: (int64, T) }
fn main() { print("x"); }
`, 'T -> T'],
];

for (const [what, src, path] of REFUSED) {
  test(`refused: ${what}`, () => {
    const r = check(src, what.replace(/\W+/g, '-').slice(0, 30));
    assert.notEqual(r.status, 0, `must be refused: ${what}`);
    assert.match(r.out, /E0104/, r.out);
    // The path is the diagnostic: "Node -> Node" and "A -> B -> A" tell a person which field to
    // move behind a pointer, which a bare "recursive type" cannot.
    assert.ok(r.out.includes(path), `the refusal must name the path ${path}: ${r.out}`);
    assert.match(r.out, /hold the field behind '\?' \(an optional\), 'Vec' or a '&' reference/);
  });
}

// THE CONTROLS: each of these is how a recursive shape is written legally, and each must compile.
const LEGAL = [
  ['an optional', `struct N { next: ?N }
fn main() { let n = N { next: none }; print(to_string(n.next == none)); }
`],
  ['a Vec', `struct M { xs: Vec<M> }
fn main() { let m = M { xs: Vec::new() }; print(to_string(m.xs.len() as int64)); }
`],
  ['a reference', `struct R { r: &R }
fn main() { print("x"); }
`],
  ['a Result of itself', `struct E { inner: Result<E> }
fn main() { print("x"); }
`],
];

for (const [what, src] of LEGAL) {
  test(`control: a struct holding itself behind ${what} still compiles`, () => {
    const r = check(src, `legal-${what.replace(/\W+/g, '-')}`);
    assert.equal(r.status, 0, `over-refused: ${what}: ${r.out}`);
  });
}

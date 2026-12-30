// A &T cannot be mutated through, and a FIELD or an INDEX was a way around it.
//
// The rule docs/SPEC.md states: a shared borrow does not let you write. It held for `*r = ...` and
// for `r.bump()` with a &mut self receiver, and it did NOT hold for `r.x = ...`, `r[i] = ...`,
// `r.inner.bump()` or `&mut r.x`. The cause was one function: placeRoot collapsed a Field or Index
// place to its ROOT binding and dropped the fact that the path crossed a &T, so the check asked
// whether `var r = &s` was mutable - and it is, because `var` describes the BINDING. `*r = ...` was
// refused and `r.x = ...` accepted inside one function for one binding, which is what makes this a
// bug rather than a design choice.
//
// THE FIVE PROGRAMS BELOW WERE ACCEPTED ON fc85a6b AND PRINTED THE MUTATED VALUE on interpreted, js
// and llvm: `let s = P { x: 1 }; var r = &s; r.x = 2;` printed 2. The last one is the serious one -
// `set(&mut r.x)` handed a callee an exclusive borrow while a shared one was live, which is the shape
// that licenses a miscompile.
//
// THE RULE IS THE FIX, NOT THE FIVE. The review that found this named three place shapes it had not
// tried - a & held in a tuple, an array of references, and a &mut field reached through a &mut
// struct - so the fix carries the reference through EVERY Field and Index, and the last three tests
// are those shapes. The two accepted controls are there for the other direction: a fix that refuses
// everything reached through a reference would be as wrong as one that refuses nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-sharedref-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const check = (name, src) => {
  const p = join(dir, name + '.ruu');
  writeFileSync(p, src);
  return spawnSync(process.execPath, [RUU, 'check', p], { encoding: 'utf8' });
};

const P = 'struct P { x: int64 }\n';

// ---- refused: a write through a shared reference, in every place shape ----
const REFUSED = [
  ['field', P + 'fn main() {\n  let s = P { x: 1 };\n  var r = &s;\n  r.x = 2;\n  print(to_string(s.x));\n}\n', /E0300/, /shared reference/],
  ['index', 'fn main() {\n  let a: [int64; 3] = [1, 2, 3];\n  var r = &a;\n  r[0] = 99;\n  print(to_string(a[0]));\n}\n', /E0300/, /shared reference/],
  ['field of a reference field', P + 'struct H { r: &P }\nfn main() {\n  let s = P { x: 1 };\n  var h = H { r: &s };\n  h.r.x = 2;\n  print(to_string(s.x));\n}\n', /E0300/, /shared reference/],
  ['method through a field of a shared reference', 'struct Inner { b: int64 }\nimpl Inner { fn bump(&mut self) { self.b = 2; } }\nstruct P { inner: Inner }\nfn main() {\n  let s = P { inner: Inner { b: 1 } };\n  var r = &s;\n  r.inner.bump();\n  print(to_string(s.inner.b));\n}\n', /E0300/, /shared reference/],
  ['exclusive borrow of a field of a shared reference', P + 'fn set(p: &mut int64) { *p = 42; }\nfn main() {\n  let s = P { x: 1 };\n  var r = &s;\n  set(&mut r.x);\n  print(to_string(s.x));\n}\n', /E0300/, /shared reference/],
  ['deref assign, which was already refused', P + 'fn main() {\n  let s = P { x: 1 };\n  var r = &s;\n  *r = P { x: 2 };\n  print(to_string(s.x));\n}\n', /E0300/, /shared reference/],
  ['a reference held in a tuple', P + 'fn main() {\n  let s = P { x: 1 };\n  var t = (&s, 7);\n  t.0.x = 2;\n  print(to_string(s.x));\n}\n', /E0300/, /shared reference/],
  ['an array of references', P + 'fn main() {\n  let a = P { x: 1 };\n  let b = P { x: 2 };\n  var arr = [&a, &b];\n  arr[0].x = 9;\n  print(to_string(a.x));\n}\n', /E0300/, /shared reference/],
];

for (const [name, src, code, words] of REFUSED) {
  test('refused: a write through a shared reference, ' + name, () => {
    const r = check('bad_' + name.replace(/[^a-z]+/g, '_'), src);
    assert.notEqual(r.status, 0, 'the program compiled and would print the mutated value');
    assert.match(r.stderr + r.stdout, code);
    assert.match(r.stderr + r.stdout, words);
  });
}

// ---- accepted: the same shapes reached through an EXCLUSIVE reference, and a mutable root ----
const ACCEPTED = [
  ['a &mut chain reaches a field method', 'struct Inner { b: int64 }\nimpl Inner { fn bump(&mut self) { self.b = 2; } }\nstruct P { inner: Inner }\nfn main() {\n  var s = P { inner: Inner { b: 1 } };\n  var r = &mut s;\n  r.inner.bump();\n  print(to_string(s.inner.b));\n}\n'],
  ['a mutable root, no reference at all', P + 'fn main() {\n  var s = P { x: 1 };\n  s.x = 2;\n  print(to_string(s.x));\n}\n'],
];

for (const [name, src] of ACCEPTED) {
  test('accepted: ' + name, () => {
    const r = check('ok_' + name.replace(/[^a-z]+/g, '_'), src);
    assert.equal(r.status, 0, r.stderr);
  });
}

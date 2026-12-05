// A callback argument crossing into a generic instantiation, for every kind of parameter type.
//
// The shape matters. `apply<T>(v: &Vec<T>, f: fn(T) -> int64)` binds T through a named instance
// (Vec<T>), which is sort_by's shape and the only one that ever broke: the generic instantiation
// carries its type arguments as text, and the backend's name parser used to know only primitives,
// named types and optionals, so a tuple, array, fn, ref or trait spelling came back as a primitive
// named by its own text and llvm and wasm refused it at the closure call. A value-bound generic
// (`fn apply1<T>(x: T, f: fn(T) -> int64)`) never broke, and the two controls below pin that: the
// direct call and the closure-inside-generic case must keep working.
//
// Every case pins the interpreter's output as a literal, and every backend must match that literal,
// not just the interpreter. A wrong expectation then shows up as an inconsistency in the test
// itself rather than as a red that can be silenced by weakening an assertion.
//
// The full list of spellings is covered by tests/type_name_roundtrip.test.js, which enumerates the
// type kinds; this file covers one of each kind end to end on all four backends. Native lanes are
// not skipped when the toolchain is missing: a box without zig goes red, on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmp, clean, interp, built } from './_fourway.js';

// The Vec-bound shape: T is bound through Vec<T>, as sort_by does it.
const vecShape = (ty, make, body, pre) => `${pre}fn apply<T>(v: &Vec<T>, f: fn(T) -> int64) -> int64 { return f(v[0]); }
fn key(a: ${ty}) -> int64 { ${body} }
fn main() {
  var v: Vec<${ty}> = Vec::new();
  v.push(${make});
  print(to_string(apply(&v, key)));
}
`;

// The two shapes that already worked, kept as controls so a regression in either is caught here.
const CONTROLS = {
  'direct call, tuple parameter': {
    src: `fn key(a: (int64, int64)) -> int64 { return a.1; }
fn main() { print(to_string(key((3, 4)))); }
`,
    out: '4',
  },
  'closure inside a generic, tuple parameter': {
    src: `fn fold<T>(v: &Vec<T>, f: fn(T) -> int64) -> int64 {
  var best: int64 = 0;
  var i: uint64 = 0;
  while i < v.len() { let r = f(v[i]); if r > best { best = r; } i = i + 1; }
  return best;
}
fn main() {
  var v: Vec<(int64, int64)> = Vec::new();
  v.push((1, 9));
  v.push((2, 4));
  print(to_string(fold(&v, |p: (int64, int64)| -> int64 { return p.1; })));
}
`,
    out: '9',
  },
};

const CASES = {
  'int64': {
    what: 'primitive control',
    src: vecShape('int64', '42', 'return a;', ''),
    out: '42',
  },
  'string': {
    what: 'string',
    src: vecShape('string', '"abc"', 'return len(a) as int64;', ''),
    out: '3',
  },
  'bytes': {
    what: 'bytes',
    src: vecShape('bytes', 'binary::from_utf8("abc")', 'return len(a) as int64;', ''),
    out: '3',
  },
  'tuple': {
    what: 'tuple, the case that surfaced the bug',
    src: vecShape('(int64, int64)', '(3, 4)', 'return a.0;', ''),
    out: '3',
  },
  'tuple3': {
    what: '3-element tuple',
    src: vecShape('(int64, int64, int64)', '(3, 4, 5)', 'return a.1;', ''),
    out: '4',
  },
  'nestedtuple': {
    what: 'nested tuple',
    src: vecShape('((int64, int64), int64)', '((1, 2), 3)', 'return a.1;', ''),
    out: '3',
  },
  'array': {
    what: 'array',
    src: vecShape('[int64; 3]', '[1, 2, 3]', 'return a[0];', ''),
    out: '1',
  },
  'struct': {
    what: 'struct, the control that always worked',
    src: vecShape('P', 'P { x: 5 }', 'return a.x;', 'struct P { x: int64 }\n'),
    out: '5',
  },
  'enum': {
    what: 'enum',
    src: vecShape('E', 'E::A(9)', 'match a { E::A(n) => { return n; }, E::B => { return 0; } }', 'enum E { A(int64), B }\n'),
    out: '9',
  },
  'vecint': {
    what: 'Vec of int64',
    src: vecShape('Vec<int64>', 'Vec::from([1, 2])', 'return a.len() as int64;', ''),
    out: '2',
  },
  'optint': {
    what: 'optional',
    src: vecShape('?int64', '4', 'match a { some(n) => { return n; }, none => { return -1; } }', ''),
    out: '4',
  },
  'opttuple': {
    what: 'optional tuple',
    src: vecShape('?(int64, int64)', '(1, 2)', 'match a { some(p) => { return p.0; }, none => { return -1; } }', ''),
    out: '1',
  },
  'optarray': {
    what: 'optional array',
    src: vecShape('?[int64; 2]', '[1, 2]', 'match a { some(v) => { return v[0]; }, none => { return -1; } }', ''),
    out: '1',
  },
  'dyn': {
    what: 'trait object',
    src: vecShape('Shape', 'Sq { s: 3 }', 'return a.area();', 'trait Shape { fn area(&self) -> int64; }\nstruct Sq { s: int64 }\nimpl Shape for Sq { fn area(&self) -> int64 { return self.s; } }\n'),
    out: '3',
  },
};

const dir = tmp();
test.after(() => clean(dir));

const run = (label, src, out) => {
  const file = join(dir, `${label.replace(/[^a-z0-9]+/gi, '_')}.ruu`);
  writeFileSync(file, src);
  const want = interp(file);
  assert.equal(want.status, 0, `${label}: the interpreter failed: ${want.err}`);
  assert.equal(want.out.trim(), out, `${label}: the pinned expectation is wrong for the interpreter (test bug, not a compiler bug)`);
  for (const backend of ['js', 'llvm', 'wasm']) {
    const got = built(file, backend, dir);
    assert.ok(!got.buildFailed, `${label}: ${backend} refused to build: ${got.err}`);
    assert.equal(got.status, 0, `${label}: ${backend} exited ${got.status}: ${got.err}`);
    assert.equal(got.out.trim(), out, `${label}: ${backend} printed something else`);
  }
};

let n = 0;
for (const [name, c] of Object.entries(CASES)) {
  test(`callback into a generic, ${c.what}: every backend prints the pinned output`, () => {
    run(`${name}${n++}`, c.src, c.out);
  });
}
for (const [name, c] of Object.entries(CONTROLS)) {
  test(`control, ${name}: every backend prints the pinned output`, () => {
    run(`control${n++}`, c.src, c.out);
  });
}

// A Vec<S> of scalar-only structs frees each element block at scope end, but only while nothing in
// the rest of the block reads an element. Reading one scalar field out of one element - `v[i].a` -
// used to take that free away and leave the header-only free in its place, so every element block
// was left behind: one 8-byte block per read, which in a loop is 1,000 blocks for 1,000 reads. A
// pair list read element by element is the shape that does this in a simulation, one read per step.
//
// A scalar field read copies a value and keeps nothing, so it is not an escape and the element walk
// stays the only free. The relaxation is gated on an all-scalar element type: an element that owns
// a string or a nested struct hands that block to a binding, and freeing it here as well would be a
// double free. Those shapes are asserted below as they are, not as they might become.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-elem-read-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  let ll = '';
  if (r.status === 0) ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  const count = (re) => (ll.match(re) ?? []).length;
  return {
    status: r.status, stderr: r.stderr ?? '',
    elems: count(/call void @ruu_rt_vec_free_elems\(/g),
    elemFields: count(/call void @ruu_rt_vec_free_elems_fields\(/g),
    shallow: count(/call void @ruu_rt_vec_free\(/g),
  };
}

const SCALAR = 'struct P { a: int64 }\n';

test('a pair list read element by element keeps the element walk', () => {
  const r = build(`${SCALAR}fn main() {\n  var v: Vec<P> = Vec::new();\n  var s: int64 = 0;\n  var i: uint64 = 0;\n  while i < 1000 {\n    v.push(P { a: i as int64 });\n    s = s + v[i].a;\n    i = i + 1;\n  }\n  print("s={s}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1, 'the element walk must be emitted once');
  assert.equal(r.shallow, 0, 'the header-only free must not take its place');
});

test('a constant index read keeps the element walk too, so the fix does not key on the index', () => {
  const r = build(`${SCALAR}fn main() {\n  var v: Vec<P> = Vec::new();\n  var s: int64 = 0;\n  var i: uint64 = 0;\n  while i < 1000 {\n    v.push(P { a: 0 });\n    s = s + v[0].a;\n    i = i + 1;\n  }\n  print("s={s}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.shallow, 0);
});

test('one read outside a loop keeps the element walk', () => {
  const r = build(`${SCALAR}fn main() {\n  var v: Vec<P> = Vec::new();\n  v.push(P { a: 3 });\n  v.push(P { a: 4 });\n  print("a={v[0].a}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.shallow, 0);
});

test('a push-only pair list is unchanged: the element walk was already there', () => {
  const r = build(`${SCALAR}fn main() {\n  var v: Vec<P> = Vec::new();\n  var i: uint64 = 0;\n  while i < 1000 {\n    v.push(P { a: i as int64 });\n    i = i + 1;\n  }\n  print("len={v.len()}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.shallow, 0);
});

test('a Vec of scalars read in a loop is unchanged: it has no element blocks to free', () => {
  const r = build('fn main() {\n  var v: Vec<int64> = Vec::new();\n  var s: int64 = 0;\n  var i: uint64 = 0;\n  while i < 1000 {\n    v.push(i as int64);\n    s = s + v[i];\n    i = i + 1;\n  }\n  print("s={s}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.shallow, 1);
  assert.equal(r.elems, 0);
});

// The string-field element moved out of this file with the commit that gave it the element walk:
// tests/vec_string_field_elem_free.test.js asserts its answer now.
// The nested-struct element moved out of this file with the commit that gave it the element-fields
// walk back: tests/vec_nested_field_read_free.test.js asserts its answer now.

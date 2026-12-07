// A Vec<S> of structs whose fields are scalars freed each element block at scope end. A struct with
// a string field never did: the element-walk gate refused any type whose fields were not all plain
// scalars, so the local fell back to the header-only free and every element block was left behind -
// 16 bytes per element pushed, and a Vec of structs with a name in it is an ordinary shape.
//
// The element walk is the right free for that type: it frees the element block and nothing else, so
// a string field that points into constant data is not touched. The element-FIELDS walk stays
// refused for this type, and that is the point of it: it frees the pointer at each offset, and
// freeing a literal's constant bytes corrupts memory instead of leaking it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-string-'));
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

const HEAD = 'struct P { name: string, a: int64 }\n';
const PUSH = '  v.push(P { name: "ab", a: 1 });\n  v.push(P { name: "cd", a: 2 });\n';

test('a Vec of structs with a string field frees each element block', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  print("len={v.len()}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1, 'the element walk must be emitted once');
  assert.equal(r.elemFields, 0, 'the fields walk would free the literal string bytes');
  assert.equal(r.shallow, 0, 'the header-only free leaves every element block behind');
});

test('reading the string field does not change the free', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  let s = v[0].name;\n  print("s={s}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.elemFields, 0);
});

test('reading the scalar field does not change the free either', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  print("a={v[0].a}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.elemFields, 0);
});

test('an element with a heap string is still freed by the element walk, and its string is not touched', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n  var base: string = "ab";\n  var made: string = base + "cd";\n  v.push(P { name: made, a: 1 });\n  print("len={v.len()}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.elemFields, 0, 'freeing the offset would free a string the element does not own here');
});

// The nested-struct element moved out of this file with the commit that gave it the element-fields
// walk back: tests/vec_nested_field_read_free.test.js asserts its answer now.

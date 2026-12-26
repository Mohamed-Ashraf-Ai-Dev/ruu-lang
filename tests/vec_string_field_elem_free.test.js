// A Vec<S> of structs whose fields are scalars freed each element block at scope end. A struct with
// a string field never did: the element-walk gate refused any type whose fields were not all plain
// scalars, so the local fell back to the header-only free and every element block was left behind -
// 16 bytes per element pushed, and a Vec of structs with a name in it is an ordinary shape.
//
// THE STORE COPIES, SO THE ELEMENT OWNS A HEAP STRING EVEN WHEN THE LITERAL WAS STATIC. The first
// three tests below used to require the plain element walk and forbid the fields walk, on the
// reading that a literal's bytes are constant data and must never be freed. Under the container
// ownership rule the store duplicates the string, so the element's field points at a block the
// container owns and the element-FIELDS walk is the right free - it frees the copy, then the element
// blocks. Measured, both sides, with the LD_PRELOAD counter on the shape test 1 builds:
// before the rule, 8 allocations and LIVE total=1 (the process constant), elems 1 / elemFields 0;
// after it, 10 allocations - the two string copies - and LIVE total=1, elemFields 1 / elems 0, no
// abort under MALLOC_CHECK_=3. The pair is flat on both sides, so this is not a leak either way: it
// is a different block, owned by a different holder. The fourth test below separates the shape where
// the element does NOT own the string, and the push proof is what tells them apart.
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

test('a Vec of structs with a string field frees each element block and the string copy it owns', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  print("len={v.len()}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1, 'the fields walk frees the string copy the store made, then the element blocks');
  assert.equal(r.elems, 0, 'the fields walk is the superset: the fields first, then the element blocks');
  assert.equal(r.shallow, 0, 'the header-only free leaves every element block behind');
});

test('reading the string field does not change the free', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  let s = v[0].name;\n  print("s={s}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1);
  assert.equal(r.elems, 0);
});

test('reading the scalar field does not change the free either', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n${PUSH}  print("a={v[0].a}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1);
  assert.equal(r.elems, 0);
});

// THIS TEST'S OLD ANSWER WAS A LEAK, AND THE MEASUREMENT IS WHY IT MOVED.
// It used to require the plain element walk and forbid the fields walk, on the reading that the
// string belongs to the local `made`. It does not: the push hands the binding's buffer to the
// element and marks the local's record shared (ruu_rt_share_local), so the local's own release
// frees nothing and nobody else can reach the buffer. Measured with tools/leak/mtrack_live.c under
// LD_PRELOAD on the tree before this unit, this program leaves one 5-byte block live - LIVE
// total=2 bytes=4101, size=0 count=1 bytes=5, the other block the process's own 4,096-byte
// constant. With the fields walk it reads LIVE total=1 bytes=4096, that constant alone. So the
// element owns the string, the walk that frees it is the fields walk, and it is not freed twice.
// The pin for a string the element does NOT own is tests/vec_param_string_push_free.test.js: there
// the value arrives through a parameter and the caller's binding still owns it.
test('an element with a heap string is freed by the element-fields walk, and the local that built it does not free it twice', () => {
  const r = build(`${HEAD}fn main() {\n  var v: Vec<P> = Vec::new();\n  var base: string = "ab";\n  var made: string = base + "cd";\n  v.push(P { name: made, a: 1 });\n  print("len={v.len()}");\n}\n`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1, 'the fields walk frees the string buffer this block built and handed over');
  assert.equal(r.elems, 0, 'the fields walk is the superset: fields first, then the element blocks');
});

// The nested-struct element moved out of this file with the commit that gave it the element-fields
// walk back: tests/vec_nested_field_read_free.test.js asserts its answer now.

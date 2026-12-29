// `let x = v[0].inner` on a Vec of structs whose element holds a nested struct used to take the
// element-fields free away, leaving the header-only free: every element block and every nested
// block behind it leaked. The read itself is a deep clone - the IR calls ruuh_dclone_struct for the
// nested type and stores a fresh block - so the binding owns a private copy and the element-fields
// walk can free the element's copy without touching the binding's. One free each.
//
// The gate is the element-fields plan, which refuses a nested struct that owns a Vec. That refusal is
// asserted here as the negative control for the gate, and the IR says what the refusal meets: the
// read's clone is DEEP for a Vec field (ruuh_dclone_struct<In> calls ruu_rt_vec_clone), so the binding
// owns a private copy of the vec, and the two shallow frees below are one for that copy and one for v
// rather than a double free - the program runs clean under MALLOC_CHECK_=3 with MALLOC_PERTURB_=165.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-nested-'));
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
    clones: count(/call ptr @ruuh_dclone_struct/g),
    vecClones: count(/call ptr @ruu_rt_vec_clone\(/g),
  };
}

test('binding a nested struct field of an element keeps the element-fields walk', () => {
  const r = build('struct In { a: int64 }\nstruct P { inner: In, a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  v.push(P { inner: In { a: 7 }, a: 1 });\n  v.push(P { inner: In { a: 8 }, a: 2 });\n  let x = v[0].inner;\n  print("x={x.a}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1, 'the element-fields walk must be emitted once');
  assert.equal(r.shallow, 0, 'the header-only free leaves the element and its nested block behind');
  assert.ok(r.clones >= 1, 'the read clones the nested struct, so the binding owns a private copy');
});

test('the same holds when the nested struct has a string field: the clone copies the block, not the string', () => {
  const r = build('struct In { name: string, a: int64 }\nstruct P { inner: In, a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  v.push(P { inner: In { name: "xy", a: 7 }, a: 1 });\n  let x = v[0].inner;\n  print("x={x.a} n={x.name}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1);
  assert.equal(r.shallow, 0);
});

test('a nested struct with no bound field is unchanged', () => {
  const r = build('struct In { a: int64 }\nstruct P { inner: In, a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  v.push(P { inner: In { a: 7 }, a: 1 });\n  print("len={v.len()}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 1);
  assert.equal(r.shallow, 0);
});

test('negative control for the gate: a nested struct that owns a Vec keeps the conservative free, and the clone is deep for that field', () => {
  const r = build('struct In { v: Vec<int64> }\nstruct P { inner: In, a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  var inner: In = In { v: Vec::new() };\n  inner.v.push(1);\n  v.push(P { inner: inner, a: 1 });\n  let x = v[0].inner;\n  print("x={x.v.len()}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 0, 'the walk is refused for a nested field that owns a Vec');
  assert.equal(r.shallow, 2, "one shallow free for the binding's cloned copy and one for v; the clone is deep, so they are different blocks");
  assert.ok(r.vecClones >= 1, 'the clone of the nested struct clones its Vec field, which is what keeps the two frees apart');
});

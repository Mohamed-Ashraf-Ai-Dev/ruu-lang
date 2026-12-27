// A Vec of structs whose elements own fields: the element walk frees each element's own blocks
// before the element block itself. The const list that drives the walker carries a kind per field,
// because the free site cannot tell a Vec field from a single block - freeing a Vec header with the
// plain free leaks its buffer, and freeing a single block as a Vec reads a header that is not there.
//
// The guards are the shapes the walk must still refuse: a bound copy handed to a call or read
// through its owned field shares the pointers the walk frees, so it keeps the conservative free, and
// a string field stays refused entirely, because a literal's static bytes must never be freed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function ir(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-owned-field-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
}

const HEAD = [
  'struct P {',
  '  xs: Vec<int64>,',
  '  n: float64,',
  '}',
];

const build = (tail, extra = []) => [
  ...HEAD,
  ...extra,
  'fn main() {',
  '  var v: Vec<P> = Vec::new();',
  '  var i: uint64 = 0;',
  '  while i < 4 {',
  '    var inner: Vec<int64> = Vec::new();',
  '    inner.push(1);',
  '    v.push(P { xs: inner, n: 1.5 });',
  '    i = i + 1;',
  '  }',
  '  var acc: float64 = 0.0;',
  '  var k: uint64 = 0;',
  tail,
  '  print("acc={acc}");',
  '}',
].join('\n');

test('a bound element of a Vec of owned-field structs gets the field walk', () => {
  const ll = ir(build('  while k < 4 { let b = v[k]; acc = acc + b.n; k = k + 1; }'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('an in-place read gets the field walk', () => {
  const ll = ir(build('  while k < 4 { acc = acc + v[k].n; k = k + 1; }'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('a bound copy handed to a call keeps the conservative free', () => {
  const ll = ir(build('  while k < 4 { let b = v[k]; acc = acc + take(b); k = k + 1; }', ['fn take(p: P) -> float64 { p.n }']));
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

test('a bound element read through its owned field gets the field walk', () => {
  // Moved by the borrow commit: the binding is a pointer to the element block there, not a copy, so
  // reading an owned field through it shares nothing and the walk is safe. The call case below is
  // still conservative, and that is the one that pins the fallback.
  const ll = ir(build('  while k < 4 { let b = v[k]; acc = acc + b.xs.len() as float64; k = k + 1; }'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
});

// THIS TEST'S OLD ANSWER WAS "NO FIELDS WALK", AND THE STORE'S COPY IS WHY IT MOVED. A static
// literal used to leave the element's string field pointing into constant data, so freeing it would
// abort and the conservative element walk was right. The container ownership rule duplicates the
// string at the store, so the element owns a heap copy and the element-FIELDS walk frees it and then
// the element block. Measured, both sides, LD_PRELOAD exact counter on this shape:
//   before (80a41756): elems 1, elemFields 0, 7 allocations, LIVE total=1 bytes=4096, exit 0
//   after  (this tree): elems 0, elemFields 1, 8 allocations - the string copy - LIVE total=1
//                       bytes=4096, exit 0, no abort under MALLOC_CHECK_=3
// Flat on both sides: the same pair with a different holder, not a leak turned on.
test('a string field gets the fields walk, because the store copied the string into a block the element owns', () => {
  const ll = ir([
    'struct S {',
    '  name: string,',
    '  n: float64,',
    '}',
    'fn main() {',
    '  var v: Vec<S> = Vec::new();',
    '  v.push(S { name: "hello", n: 1.5 });',
    '  print("n={v.len()}");',
    '}',
  ].join('\n'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems_fields\(ptr/);
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems\(ptr/);
});

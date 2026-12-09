// Binding one element of a Vec of structs to a local used to take the element walk away from the
// whole vector: the proof that decides the walk treated `let b = v[i]` as an unknown mention, so a
// loop over a Vec of structs leaked every element block. The binding copies the element by value
// into its own slot and keeps no pointer into the buffer, which is the same argument the field read
// `v[i].a` already relied on, one level up.
//
// The guard is the third case: an element handed to a call is not a binding, the proof still cannot
// decide it, and the vector keeps the conservative buffer-only free. A leak rather than a guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function ir(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-elem-bind-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
}

const STRUCT = [
  'struct S {',
  '  a: int64,',
  '  b: int64,',
  '}',
];

const body = (tail) => [
  ...STRUCT,
  'fn main() {',
  '  var v: Vec<S> = Vec::new();',
  '  var i: uint64 = 0;',
  '  while i < 4 { v.push(S { a: 1, b: 2 }); i = i + 1; }',
  '  var s: int64 = 0;',
  '  var k: uint64 = 0;',
  tail,
  '  print("s={s}");',
  '}',
].join('\n');

test('binding an element keeps the element walk', () => {
  const ll = ir(body('  while k < 4 { let b = v[k]; s = s + b.a; k = k + 1; }'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems\(ptr/, 'a bound element must not take the walk away');
});

test('reading a field in place keeps the element walk', () => {
  const ll = ir(body('  while k < 4 { s = s + v[k].a; k = k + 1; }'));
  assert.match(ll, /call void @ruu_rt_vec_free_elems\(ptr/);
});

test('an element handed to a call keeps the conservative free', () => {
  const src = [
    ...STRUCT,
    'fn take(x: S) -> int64 { x.a }',
    'fn main() {',
    '  var v: Vec<S> = Vec::new();',
    '  var i: uint64 = 0;',
    '  while i < 4 { v.push(S { a: 1, b: 2 }); i = i + 1; }',
    '  var s: int64 = 0;',
    '  var k: uint64 = 0;',
    '  while k < 4 { s = s + take(v[k]); k = k + 1; }',
    '  print("s={s}");',
    '}',
  ].join('\n');
  const ll = ir(src);
  assert.doesNotMatch(ll, /call void @ruu_rt_vec_free_elems\(ptr/, 'an escaped element must not get the walk');
  assert.match(ll, /call void @ruu_rt_vec_free\(ptr/);
});

// A closure that captures a Vec owns the cell the Vec lives in, and the cell's free has to take the
// Vec with it. Only a Vec of scalars used to qualify for that: a captured Vec of structs was
// recorded as cell-only, so the header, the buffer and every element block were left behind when
// the block freed the cell - 4 blocks and 104 bytes for two elements.
//
// The record now carries the element walk as well, so the free that runs is the same walk the
// non-captured case uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-closure-vec-'));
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
    shallow: count(/call void @ruu_rt_vec_free\(/g),
  };
}

test('a captured Vec of structs is freed with its elements when the block frees the cell', () => {
  const r = build('struct P { a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  let add = || { v.push(P { a: 3 }); };\n  add();\n  add();\n  print("len={v.len()} a={v[0].a}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1, 'the element walk must be emitted once');
  assert.equal(r.shallow, 0, 'the header-only free leaves the elements behind');
});

test('a captured Vec of scalars keeps the header-only free, because it has no element blocks', () => {
  const r = build('fn main() {\n  var v: Vec<int64> = Vec::new();\n  let add = || { v.push(7); };\n  add();\n  print("len={v.len()}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.shallow, 1);
  assert.equal(r.elems, 0);
});

test('a captured Vec of structs with a string field is freed the same way', () => {
  const r = build('struct P { name: string, a: int64 }\nfn main() {\n  var v: Vec<P> = Vec::new();\n  let add = || { v.push(P { name: "ab", a: 1 }); };\n  add();\n  print("len={v.len()}");\n}\n');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elems, 1);
  assert.equal(r.shallow, 0);
});

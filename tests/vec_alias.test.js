import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// An aggregate (Vec, struct, tuple, array) read out of an element, a field or a dereference is
// a deep copy wherever it is bound, assigned, passed, pushed, inserted, set or returned. The
// interpreter copies there; llvm and wasm used to hand out the same block, so a write through
// the new name showed up in the old one. Each backend must print what the interpreter prints.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

const PROGRAMS = {
 "vec_of_vec": "struct Box { items: Vec<int32> }\nfn take(v: Vec<int32>) -> uint64 { var q = v; q.push(9); q.len() }\nfn field_of(b: &Box) -> Vec<int32> { b.items }\nfn main() {\n  var vv: Vec<Vec<int32>> = Vec::new();\n  var a: Vec<int32> = Vec::new();\n  a.push(1);\n  vv.push(a);\n  var w = vv[0];\n  w.push(2);\n  var x = field_of(&Box { items: vv[0] });\n  x.push(3);\n  var b = Box { items: vv[0] };\n  b.items.push(4);\n  var other: Vec<int32> = Vec::new();\n  other = vv[0];\n  other.push(5);\n  print(to_string(take(vv[0])));\n  var u: Vec<Vec<int32>> = Vec::new();\n  u.push(vv[0]);\n  u[0].push(6);\n  print(to_string(vv[0].len()));\n  print(to_string(w.len()));\n  print(to_string(x.len()));\n  print(to_string(b.items.len()));\n  print(to_string(other.len()));\n  print(to_string(u[0].len()));\n  let br = &vv;\n  var d = (*br)[0];\n  d.push(7);\n  print(to_string(vv[0].len()));\n  print(to_string(d.len()));\n  extra();\n}\nfn extra() {\n  var vv: Vec<Vec<int32>> = Vec::new();\n  var a: Vec<int32> = Vec::new();\n  a.push(1);\n  vv.push(a);\n  vv.push(vv[0]);\n  vv.insert(0, vv[1]);\n  vv.set(1, vv[0]);\n  vv[2].push(8);\n  vv[0].push(9);\n  print(to_string(vv[0].len()));\n  print(to_string(vv[1].len()));\n  print(to_string(vv[2].len()));\n}\n",
 "vec_of_struct_tuple_array": "struct Box { items: Vec<int32> }\nstruct P { x: int32, y: int32 }\nfn main() {\n  var bs: Vec<Box> = Vec::new();\n  var it: Vec<int32> = Vec::new();\n  it.push(1);\n  bs.push(Box { items: it });\n  bs.push(bs[0]);\n  bs[1].items.push(2);\n  var c = bs[0];\n  c.items.push(3);\n  print(to_string(bs[0].items.len()));\n  print(to_string(bs[1].items.len()));\n  print(to_string(c.items.len()));\n  var p: Vec<P> = Vec::new();\n  p.push(P { x: 1, y: 2 });\n  p.push(p[0]);\n  p[1].x = 5;\n  print(to_string(p[0].x));\n  print(to_string(p[1].x));\n  p.insert(0, p[1]);\n  p[0].x = 7;\n  p.set(2, p[1]);\n  p[2].x = 8;\n  var q = p[1];\n  q.x = 99;\n  print(to_string(p[0].x));\n  print(to_string(p[1].x));\n  print(to_string(p[2].x));\n  var t: Vec<(int32, int32)> = Vec::new();\n  t.push((1, 2));\n  t.push(t[0]);\n  var tq = t[0];\n  tq.0 = 9;\n  print(to_string(t[0].0));\n  var ar: Vec<[int32; 2]> = Vec::new();\n  ar.push([1, 2]);\n  ar.push(ar[0]);\n  ar[1][0] = 5;\n  var aq = ar[0];\n  aq[1] = 8;\n  print(to_string(ar[0][0]));\n  print(to_string(ar[1][0]));\n  print(to_string(ar[0][1]));\n}\n",
 "h06_struct_elems": "struct P { x: int32, y: int32 }\nfn main() {\n  var p: Vec<P> = Vec::new(); p.push(P { x: 1, y: 2 });\n  p.push(p[0]); p[1].x = 5; print(to_string(p[0].x) + \" \" + to_string(p[1].x));\n  p.insert(0, p[1]); p[0].y = 7; print(to_string(p[1].y) + \" \" + to_string(p[0].y));\n  p.set(2, p[0]); p[2].x = 11; print(to_string(p[0].x) + \" \" + to_string(p[2].x));\n  var q = p[1]; q.x = 99; print(to_string(p[1].x));\n}\n",
 "h07_tuple_array": "fn main() {\n  var p: Vec<(int32, int32)> = Vec::new(); p.push((1, 2));\n  p.push(p[0]); p[1].0 = 5; print(to_string(p[0].0) + \" \" + to_string(p[1].0));\n  var a: Vec<[int32; 2]> = Vec::new(); a.push([1, 2]); a.push(a[0]); a[1][0] = 9; print(to_string(a[0][0]) + \" \" + to_string(a[1][0]));\n  var t = a[0]; t[1] = 77; print(to_string(a[0][1]));\n}\n",
 "h26_struct_with_vec": "struct Box { items: Vec<int32> }\nfn mk(n: int32) -> Box { var v: Vec<int32> = Vec::new(); v.push(n); Box { items: v } }\nfn main() {\n  var bs: Vec<Box> = Vec::new(); bs.push(mk(1)); bs.push(bs[0]); bs[1].items.push(2);\n  var c = bs[0]; c.items.push(3);\n  print(to_string(bs[0].items.len()) + \" \" + to_string(bs[1].items.len()) + \" \" + to_string(c.items.len()));\n}\n",
 "al2_return_elem": "fn first(vv: &Vec<Vec<int32>>) -> Vec<int32> { vv[0] }\nfn main() {\n  var vv: Vec<Vec<int32>> = Vec::new();\n  var a: Vec<int32> = Vec::new();\n  a.push(1);\n  vv.push(a);\n  var w = vv[0];\n  w.push(2);\n  var x = first(&vv);\n  x.push(3);\n  print(to_string(vv[0].len()));\n  print(to_string(w.len()));\n}\n",
 "j08_tuple_pattern": "fn main() {\n  var ts: Vec<(Vec<int32>, int32)> = Vec::new(); var a: Vec<int32> = Vec::new(); a.push(1); ts.push((a, 1));\n  match ts[0] { (w, n) => { var z = w; z.push(9); print(to_string(z.len())); } }\n  print(to_string(ts[0].0.len()));\n}\n",
 "j06_move_capture": "fn main() {\n  var vv: Vec<Vec<int32>> = Vec::new(); vv.push(Vec::new()); vv[0].push(1);\n  var w = vv[0];\n  let c = move || w.len();\n  w.push(5);\n  print(to_string(c()));\n}\n",
 "i10_tuple_pattern_copy": "fn main() {\n  var ts: Vec<(Vec<int32>, int32)> = Vec::new(); var a: Vec<int32> = Vec::new(); a.push(1); ts.push((a, 1));\n  ts.push(ts[0]); ts[1].0.push(2);\n  match ts[0] { (w, n) => { var z = w; z.push(9); print(to_string(z.len()) + to_string(n)); } }\n  print(to_string(ts[0].0.len()) + \" \" + to_string(ts[1].0.len()));\n}\n",
 "k11_tuple_destructure_let": "fn main() {\n  var ts: Vec<(Vec<int32>, int32)> = Vec::new(); var a: Vec<int32> = Vec::new(); a.push(1); ts.push((a, 1));\n  match ts[0] { (w, n) => { var z = w; z.push(9); print(to_string(z.len())); } }\n  var (p, q) = ts[0]; p.push(5); print(to_string(ts[0].0.len()) + to_string(q));\n}\n",
 "k15_move_closure_called_twice": "fn main() {\n  var a: Vec<int32> = Vec::new(); a.push(1);\n  let c = move || { var z = a; z.push(1); z.len() };\n  print(to_string(c()) + \" \" + to_string(c()));\n}\n"
};

for (const [name, src] of Object.entries(PROGRAMS)) {
  const file = join(tmp('ruu-alias-'), 'main.ruu');
  writeFileSync(file, src);
  const want = ruu('run', file);
  test(`${name}: interpreter runs`, () => { assert.equal(want.status, 0, want.stderr); });
  for (const be of ['llvm', 'wasm']) {
    const a = getBackend(be).available();
    test(`${name}: ${be} matches the interpreter`, a.ok ? {} : { skip: a.reason }, () => {
      const out = join(tmp('ruu-alias-o-'), 'out');
      const r = ruu('build', file, `--backend=${be}`, `--out=${out}`);
      assert.equal(r.status, 0, r.stderr);
      const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
      assert.equal(run.stdout, want.stdout);
    });
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A by-value Vec<scalar> parameter is freed by the callee on every exit, but only when the callee
// only touches it through whitelisted Vec uses and is never used as a value. A call site passes the
// block itself only for a Vec::new()/from() expression or a never-reassigned local made by one, in
// the same loop depth; a loop-carried local, a for-loop binding, an element, a field, a forwarded
// parameter or a reassigned local gets a private copy. Output must equal the interpreter's.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const frees = (t) => (t.match(/call void @ruu_rt_vec_free/g) ?? []).length;
const CASES = [
  // sum() frees on fall-through, early() on both returns. The 4th free is `vv`, the
  // `Vec<Vec<int32>>` local in main: e1fbb22 stopped requiring a scalar element type before the
  // scope-exit gate frees a fresh Vec's own 24-byte header, so a fresh non-scalar local is freed
  // now and was not before. The expectation moved 3 -> 4 for that reason, not by drift.
  ['loop-and-for-binding', "fn sum(v: Vec<int32>) -> int32 {\n  var t = 0; var i = 0;\n  while i < (v.len() as int32) { t += v[i as uint64]; i += 1; }\n  t\n}\nfn early(v: Vec<int32>, k: int32) -> int32 { if k > 5 { return -1; } v[0] + k }\nfn main() {\n  var total = 0;\n  var n = 0;\n  while n < 200000 {\n    var a: Vec<int32> = Vec::new(); a.push(n); a.push(2);\n    total += sum(a) % 7;\n    var b: Vec<int32> = Vec::new(); b.push(1);\n    total += early(b, n % 9);\n    total += sum(Vec::from([1, 2, 3]));\n    n += 1;\n  }\n  var keep: Vec<int32> = Vec::new(); keep.push(5);\n  var m = 0;\n  var ks = sum(keep);\n  while m < 3 { total += ks; m += 1; }\n  var vv: Vec<Vec<int32>> = Vec::new(); var k2: Vec<int32> = Vec::new(); k2.push(5); vv.push(k2);\n  for x in vv { total += sum(x); }\n  total += sum(vv[0]);\n  print(to_string(total) + \" \" + to_string(vv[0].len()));\n}\n", '2200024 1\n', 4],
  // two(), fwd, rec, pick, sums of elements and fields, a reassigned local, a move closure
  ['hostile-call-sites', "struct S { a: Vec<int32> }\nfn sum(v: Vec<int32>) -> int32 { var t = 0; var i = 0; while i < (v.len() as int32) { t += v[i as uint64]; i += 1; } t }\nfn two(a: Vec<int32>, b: Vec<int32>) -> int32 { a.len() as int32 * 10 + b.len() as int32 }\nfn fwd(v: Vec<int32>) -> int32 { sum(v) + 1 }\nfn rec(v: Vec<int32>, n: int32) -> int32 { if n == 0 { return sum(v); } var w: Vec<int32> = Vec::new(); w.push(n); rec(w, n - 1) }\nfn pick(c: bool, v: Vec<int32>) -> int32 { if c { return v[0]; } v.len() as int32 }\nfn main() {\n  var out = 0;\n  var p: Vec<int32> = Vec::new(); p.push(1); p.push(2);\n  p = Vec::new(); p.push(9);\n  out += sum(p);\n  var s = S { a: Vec::new() }; s.a.push(4);\n  out += sum(s.a);\n  var q: Vec<int32> = Vec::new(); q.push(3);\n  var r: Vec<int32> = Vec::new(); r.push(4); r.push(5);\n  out += two(q, r);\n  var f: Vec<int32> = Vec::new(); f.push(6);\n  out += fwd(f);\n  out += rec(Vec::from([7]), 3);\n  var i = 0;\n  while i < 3 { var z: Vec<int32> = Vec::new(); z.push(i); var z2: Vec<int32> = Vec::new(); z2.push(i + 1); out += sum(z) + pick(i > 0, z2); i += 1; }\n  var vv: Vec<Vec<int32>> = Vec::new(); var e: Vec<int32> = Vec::new(); e.push(8); vv.push(e);\n  out += sum(vv[0]) + sum(vv[0]);\n  let g = move || sum(vv[0]);\n  out += g() + g();\n  var h: Vec<int32> = Vec::new(); h.push(2);\n  out += sum(h);\n  print(to_string(out) + \" \" + to_string(vv[0].len()));\n}\n", '76 1\n', 5],
];
for (const [name, src, expected, wantFrees] of CASES) {
  const file = join(tmp('ruu-prm-'), 'main.ruu');
  writeFileSync(file, src);
  test(`${name}: interpreter reference`, () => {
    const r = ruu('run', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected);
  });
  for (const be of ['llvm', 'wasm']) {
    const a = getBackend(be).available();
    test(`${name}: ${be} prints the same and drops ${wantFrees} times`, a.ok ? {} : { skip: a.reason }, () => {
      const out = join(tmp('ruu-prm-o-'), 'out');
      const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
      assert.equal(b.status, 0, b.stderr);
      assert.equal(frees(readFileSync(join(out, 'program.ll'), 'utf8')), wantFrees);
      const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
      assert.equal(run.stdout, expected);
    });
  }
}

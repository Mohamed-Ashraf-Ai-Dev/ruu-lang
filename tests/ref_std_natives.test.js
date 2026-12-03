import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A reference held in a local or a parameter is the address of the slot that holds the Vec, Map,
// StrMap or StrSet pointer. A std native (collections::map_len, smap_len, map_keys, get, len)
// used to be handed that slot address and read garbage; only a direct `&m` argument worked.
// A ref to a ref to a Vec (the checker auto-derefs it) is peeled to the Vec as well; the same shape
// for Map and StrMap is rejected by the checker (E0200). Covered: ref locals, & and &mut params, a ref to a struct field, for Map, StrMap and Vec.
const BIN = new URL('../bin/ruu.js', import.meta.url).pathname;
const dirs = [];
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
const ruu = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const SRC = "struct H { m: Map, s: StrMap }\nfn ln(m: &Map) -> uint64 { return collections::map_len(m); }\nfn gm(m: &StrMap) -> uint64 { return collections::smap_len(m); }\nfn gk(m: &Map) -> int64 { let ks = collections::map_keys(m); return len(ks) as int64; }\nfn mm(m: &mut Map) -> uint64 { return collections::map_len(m); }\nfn main() {\n  var m = collections::map_new();\n  m = collections::map_set(m, \"a\", 1);\n  m = collections::map_set(m, \"b\", 2);\n  var s = collections::smap_new(); s = collections::smap_set(s, \"a\", \"b\");\n  let r = &m;\n  let rs = &s;\n  print(to_string(collections::map_len(r)) + \" \" + to_string(ln(&m)) + \" \" + to_string(ln(r)) + \" \" + to_string(gk(&m)) + \" \" + to_string(gk(r)));\n  print(to_string(collections::smap_len(rs)) + \" \" + to_string(gm(&s)) + \" \" + to_string(gm(rs)));\n  print(to_string(mm(&mut m)));\n  let h = H { m: m, s: s };\n  let rh = &h;\n  print(to_string(ln(&h.m)) + \" \" + to_string(gm(&h.s)) + \" \" + to_string(collections::map_len(rh.m)));\n  var v: Vec<int32> = Vec::new(); v.push(1);\n  let rv = &v;\n  print(to_string(collections::get(rv, 0)));\n  main9();\n}\nfn g(v: &Vec<int32>) -> int32 { let x = collections::get(v, 0); return match x { Ok(a) => a, Err(_) => -1 }; }\nfn gl(v: &Vec<int32>) -> uint64 { return collections::len(v); }\nfn main9() {\n  var v: Vec<int32> = Vec::new(); v.push(5); v.push(6);\n  let rv = &v;\n  print(to_string(g(&v)) + \" \" + to_string(g(rv)) + \" \" + to_string(gl(&v)) + \" \" + to_string(gl(rv)));\n  print(to_string(collections::len(rv)) + \" \" + to_string(collections::len(&v)));\n}\n";
const SRC2 = "fn lnm(v: &mut Vec<int64>) -> uint64 { let r = &v; return collections::len(r); }\nfn lnr(v: &Vec<int64>) -> uint64 { let r = &v; return collections::len(r); }\nfn main() {\n  var v: Vec<int64> = Vec::new(); v.push(1); v.push(2);\n  print(to_string(lnr(&v)));\n  print(to_string(lnm(&mut v)));\n  let a = &v; let b = &a;\n  print(to_string(collections::len(b)));\n  print(to_string(collections::len(& &v)));\n  print(to_string(collections::len(&a)));\n}\n";
const cases = [[SRC, '2 2 2 2 2\n1 1 1\n2\n2 1 2\nResult::Ok(1)\n5 5 2 2\n2 2\n'], [SRC2, '2\n2\n2\n2\n2\n']];
cases.forEach(([src, expect], ci) => {
  const file = join(tmp('ruu-refstd-'), 'main.ruu');
  writeFileSync(file, src);
  const want = ruu('run', file).stdout;
  test(`case ${ci}: interpreter reference`, () => { assert.equal(want, expect); });
  for (const be of ['llvm', 'wasm']) {
    const a = getBackend(be).available();
    test(`case ${ci} ${be}: refs reach std natives`, a.ok ? {} : { skip: a.reason }, () => {
      const out = join(tmp('ruu-refstd-o-'), 'out');
      const b = ruu('build', file, `--backend=${be}`, `--out=${out}`);
      assert.equal(b.status, 0, b.stderr);
      const run = be === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
      assert.equal(run.stdout, want);
    });
  }
});

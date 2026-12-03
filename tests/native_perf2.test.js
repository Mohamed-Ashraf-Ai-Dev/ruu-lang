import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
// Inline call checks and inline div/rem on --backend=llvm: same stdout, stderr and exit as `ruu run`.
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-nperf-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, NODE_NO_WARNINGS: '1' };
const ruu = (cwd, ...a) => spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), ...a], { encoding: 'utf8', env, cwd });
let n = 0;
// Builds `source` natively and runs it next to `ruu run`, both from the same directory so paths match.
function both(source, backend = 'llvm') {
  const d = join(dir, `t${n++}`);
  spawnSync('mkdir', ['-p', d]);
  const file = join(d, 'p.ruu');
  writeFileSync(file, source);
  const want = ruu(d, 'run', 'p.ruu');
  const b = ruu(d, 'build', 'p.ruu', `--backend=${backend}`, '--out=out');
  if (b.status !== 0) return { want, built: b };
  const got = backend === 'wasm'
    ? spawnSync(process.execPath, [join(d, 'out/program.mjs')], { encoding: 'utf8', env, cwd: d })
    : spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env, cwd: d });
  return { want, got, built: b };
}
function same(r) {
  assert.equal(r.built.status, 0, r.built.stderr + r.built.stdout);
  assert.equal(r.got.status, r.want.status, r.got.stderr);
  assert.equal(r.got.stdout, r.want.stdout);
  assert.equal(r.got.stderr, r.want.stderr);
}

test("llvm: sort_int (insertion and radix paths) matches ruu run", opts, () => {
  const r = both("fn gen(n: int64, seed: int64, mode: int64) -> Vec<int64> {\n  var v: Vec<int64> = Vec::new();\n  var x: int64 = seed;\n  var i: int64 = 0;\n  while i < n {\n    x = (x * 48271) % 2147483647;\n    if mode == 0 { v.push(x - 1000000000); }\n    else if mode == 1 { v.push(x % 5 - 2); }\n    else if mode == 2 { v.push((x - 1000000000) * 4294967296); }\n    else if mode == 3 { v.push(n - i); }\n    else { v.push(7); }\n    i += 1;\n  }\n  return v;\n}\nfn check(n: int64, seed: int64, mode: int64) {\n  let s = collections::sort_int(gen(n, seed, mode));\n  var h: int64 = 0;\n  var i: int64 = 0;\n  var ok = true;\n  while i < s.len() as int64 {\n    let e = s.get(i as uint64) ?? 0;\n    if i > 0 { if (s.get((i - 1) as uint64) ?? 0) > e { ok = false; } }\n    h = (h * 31 + e) % 1000003;\n    i += 1;\n  }\n  print(to_string(n) + \" \" + to_string(mode) + \" \" + to_string(ok) + \" \" + to_string(h));\n}\nfn main() {\n  var m: int64 = 0;\n  while m < 5 {\n    check(0, 3, m); check(1, 3, m); check(63, 3, m); check(64, 5, m); check(65, 7, m); check(300, 11, m); check(5000, 13, m);\n    m += 1;\n  }\n  var big: Vec<int64> = Vec::new();\n  var k: int64 = 0;\n  while k < 20 {\n    let r = k % 5;\n    if r == 0 { big.push(9223372036854775807); }\n    else if r == 1 { big.push(0 - 9223372036854775807 - 1); }\n    else if r == 2 { big.push(0); }\n    else if r == 3 { big.push(0 - 1); }\n    else { big.push(1); }\n    k += 1;\n  }\n  let sb = collections::sort_int(big);\n  print(to_string(sb));\n}\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: map with prefix-keyed nodes matches ruu run (non-ASCII, shared prefixes, remove, merge)", opts, () => {
  const r = both("fn main() {\n  var keys: Vec<string> = Vec::new();\n  keys.push(\"\"); keys.push(\"a\"); keys.push(\"ab\"); keys.push(\"abcdefg\"); keys.push(\"abcdefgh\"); keys.push(\"abcdefghi\");\n  keys.push(\"abcdefgh0\"); keys.push(\"abcdefgh1\"); keys.push(\"abcdefg\"); keys.push(\"b\"); keys.push(\"B\"); keys.push(\"\u00e9\"); keys.push(\"\u00e9e\");\n  keys.push(\"abcdefg\u00e9\"); keys.push(\"abcdefgh\u00e9\"); keys.push(\"\u65e5\u672c\u8a9e\"); keys.push(\"\u65e5\u672c\"); keys.push(\"\ud83d\ude00\"); keys.push(\"\\u{FF5E}\"); keys.push(\"zzzzzzzz\");\n  keys.push(\"zzzzzzzzz\"); keys.push(\"zzzzzzz\"); keys.push(\"0\"); keys.push(\"00\"); keys.push(\"0000000\"); keys.push(\"00000000\"); keys.push(\"000000000\");\n  var m = collections::map_new();\n  var i: int64 = 0;\n  while i < keys.len() as int64 {\n    m = collections::map_set(m, keys[i as uint64], i);\n    i += 1;\n  }\n  let snap = core::clone(&m);\n  m = collections::map_set(m, \"abcdefgh\", 100);\n  m = collections::map_remove(m, \"ab\");\n  m = collections::map_remove(m, \"\u65e5\u672c\");\n  m = collections::map_remove(m, \"nothere\");\n  print(to_string(collections::map_len(m)));\n  print(to_string(collections::map_len(snap)));\n  print(to_string(collections::map_keys(m)));\n  print(to_string(collections::map_values(m)));\n  print(to_string(collections::map_keys(snap)));\n  i = 0;\n  while i < keys.len() as int64 {\n    let k = keys[i as uint64];\n    print(k + \" \" + to_string(collections::map_has(m, k)) + \" \" + to_string(collections::map_get(m, k) ?? -1) + \" \" + to_string(collections::map_get(snap, k) ?? -1));\n    i += 1;\n  }\n  print(to_string(collections::map_has(m, \"abcdefgh2\")));\n  let mm = collections::map_merge(core::clone(&snap), core::clone(&m));\n  print(to_string(collections::map_pairs(mm)));\n  var big = collections::map_new();\n  var j: int64 = 0;\n  while j < 3000 { big = collections::map_set(big, to_string((j * 7919) % 3001) + \"x\", j); j += 1; }\n  var s: int64 = 0;\n  j = 0;\n  while j < 3001 { s += collections::map_get(big, to_string(j) + \"x\") ?? 0; j += 1; }\n  print(to_string(s));\n  j = 0;\n  while j < 3001 { big = collections::map_remove(big, to_string(j * 2 % 3001) + \"x\"); j += 1; }\n  print(to_string(collections::map_len(big)));\n}\n");
  same(r);
  assert.equal(r.got.status, 0);
});

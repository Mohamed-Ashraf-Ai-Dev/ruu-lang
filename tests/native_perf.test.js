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

test("llvm: signed div and rem by positive, negative, and ordinary values", opts, () => {
  const r = both("fn main() { var a: int64 = 0 - 17; var b: int64 = 5; print(to_string(a / b)); print(to_string(a % b)); print(to_string(17 / (0 - 5))); print(to_string(17 % (0 - 5))); print(to_string(a / (0 - 1))); print(to_string(a % (0 - 1))); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: division by zero keeps its located trap", opts, () => {
  const r = both("fn f(d: int64) -> int64 { return 10 / d; }\nfn main() { print(to_string(f(2))); print(to_string(f(0))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: remainder by zero keeps its located trap", opts, () => {
  const r = both("fn f(d: int64) -> int64 { return 10 % d; }\nfn main() { print(to_string(f(0))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: int64 minimum divided by -1 overflows exactly like the interpreter", opts, () => {
  const r = both("fn f(d: int64) -> int64 { var m: int64 = 0 - 9223372036854775807 - 1; return m / d; }\nfn main() { print(to_string(f(0 - 1))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: int64 minimum remainder -1 is zero", opts, () => {
  const r = both("fn f(d: int64) -> int64 { var m: int64 = 0 - 9223372036854775807 - 1; return m % d; }\nfn main() { print(to_string(f(0 - 1))); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: int32 minimum divided by -1 overflows", opts, () => {
  const r = both("fn f(d: int32) -> int32 { var m: int32 = 0 - 2147483647 - 1; return m / d; }\nfn main() { print(to_string(f(0 - 1))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: unsigned div and rem over the full uint64 range", opts, () => {
  const r = both("fn main() { var a: uint64 = 18446744073709551615; var b: uint64 = 10; print(to_string(a / b)); print(to_string(a % b)); var c: uint8 = 200; var d: uint8 = 7; print(to_string(c / d)); print(to_string(c % d)); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: unsigned division by zero", opts, () => {
  const r = both("fn f(d: uint64) -> uint64 { return 5 / d; }\nfn main() { print(to_string(f(0))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: deep recursion still traps cleanly at the depth limit", opts, () => {
  const r = both("fn r(n: int64) -> int64 { if n == 0 { return 0; } return 1 + r(n - 1); }\nfn main() { print(to_string(r(9000))); print(to_string(r(20000))); }\n");
  same(r);
  assert.equal(r.got.status, 1);
});
test("llvm: call depth is restored after returns, so many sequential calls never hit the limit", opts, () => {
  const r = both("fn id(n: int64) -> int64 { return n; }\nfn main() { var i: int64 = 0; var s: int64 = 0; while i < 200000 { s = s + id(i); i = i + 1; } print(to_string(s)); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: an early return inside nested calls keeps the depth balanced", opts, () => {
  const r = both("fn g(n: int64) -> int64 { if n > 3 { return n; } return g(n + 1); }\nfn h(n: int64) -> int64 { if n % 2 == 0 { return g(n); } return n; }\nfn main() { var i: int64 = 0; var s: int64 = 0; while i < 50000 { s = s + h(i); i = i + 1; } print(to_string(s)); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test("llvm: a worker thread has its own depth counter", opts, () => {
  const r = both("fn r(n: int64) -> int64 { if n == 0 { return 0; } return 1 + r(n - 1); }\nfn w(n: int64) -> int64 { return r(n); }\nfn main() { let h = concurrent::spawn_int64(w, 1000); print(to_string(r(5000) + concurrent::join_int64(h))); }\n");
  same(r);
  assert.equal(r.got.status, 0);
});
test('wasm: inline call checks and div/rem match the interpreter', opts, () => {
  const r = both('fn r(n: int64) -> int64 { if n == 0 { return 0; } return 1 + r(n - 1); }\nfn main() { var a: int64 = 0 - 17; print(to_string(a / 5)); print(to_string(a % 5)); print(to_string(r(3000))); }\n', 'wasm');
  same(r);
});

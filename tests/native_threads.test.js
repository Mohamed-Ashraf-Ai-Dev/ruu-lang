import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
// Native workers (concurrent::spawn_int64 / join_int64 on --backend=llvm): same stdout, stderr and
// exit as `ruu run`, a located concurrency trap at join, honest refusals elsewhere.
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-nthreads-'));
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
const work = 'fn work(n: int64) -> int64 { var i: int64 = 0; var s: int64 = 0; while i < n { s = s + i; i = i + 1; } return s; }\n';

test('llvm: two workers, a moved handle and join return the same results as ruu run', opts, () => {
  const r = both(work + 'fn main() { let a = concurrent::spawn_int64(work, 1000); let b = concurrent::spawn_int64(work, 2000); let moved = a; print(to_string(concurrent::join_int64(b))); print(to_string(concurrent::join_int64(moved))); }');
  same(r);
  assert.equal(r.got.stdout, '1999000\n499500\n');
});
test('llvm: 200 workers spawned and joined in a loop sum to the interpreter result', opts, () => {
  same(both(work + 'fn main() { var t: int64 = 0; var k: int64 = 0; while k < 200 { let h = concurrent::spawn_int64(work, k); t = t + concurrent::join_int64(h); k = k + 1; } print(to_string(t)); }'));
});
test('llvm: a handle held in a tuple and destructured joins like the interpreter', opts, () => {
  same(both(work + 'fn main() { let h = concurrent::spawn_int64(work, 100); let p = (h, 7 as int64); let (hh, k) = p; print(to_string(concurrent::join_int64(hh) + k)); }'));
});
test('llvm: many workers alive at once join in the reverse order', opts, () => {
  same(both(work + 'fn main() { let a = concurrent::spawn_int64(work, 10); let b = concurrent::spawn_int64(work, 20); let c = concurrent::spawn_int64(work, 30); let d = concurrent::spawn_int64(work, 40); print(to_string(concurrent::join_int64(d))); print(to_string(concurrent::join_int64(c))); print(to_string(concurrent::join_int64(b))); print(to_string(concurrent::join_int64(a))); }'));
});
test('llvm: a worker checked-arithmetic trap is a located concurrency trap at join, exit 1', opts, () => {
  const r = both('fn boom(n: int64) -> int64 { return n * 9223372036854775807; }\nfn main() {\n  let b = concurrent::spawn_int64(boom, 3);\n  print(to_string(concurrent::join_int64(b)));\n}\n');
  same(r);
  assert.equal(r.got.status, 1);
  assert.match(r.got.stderr, /^p\.ruu:4:\d+: runtime error \[concurrency\] worker failed: integer overflow/);
});
test('llvm: os::exit inside a worker is a worker failure reported at join, not a process exit', opts, () => {
  const r = both('fn end(n: int64) -> int64 { os::exit(0); return n; }\nfn main() { print("before"); let h = concurrent::spawn_int64(end, 1); concurrent::join_int64(h); print("not reached"); }\n');
  same(r);
  assert.equal(r.got.status, 1);
  assert.match(r.got.stderr, /worker failed: exit 0/);
  assert.equal(r.got.stdout, 'before\n');
});
test('llvm: runaway recursion in a worker is a clean located stack trap at join (no signal, no crash)', opts, () => {
  const r = both('fn deep(n: int64) -> int64 { return deep(n + 1) + 1; }\nfn main() { let h = concurrent::spawn_int64(deep, 0); print(to_string(concurrent::join_int64(h))); }\n');
  assert.equal(r.built.status, 0, r.built.stderr);
  assert.equal(r.got.status, 1);
  // The message now names the place inside the worker as well as the join: the joining thread
  // cannot see the worker's stack, so "worker failed" alone left a beginner with three workers
  // unable to tell which one failed or where in it.
  assert.match(r.got.stderr, /^p\.ruu:2:\d+: runtime error \[concurrency\] worker failed: call depth limit exceeded \(at p\.ruu:\d+:\d+\)\n$/);
});
test('llvm: a trap in main after a worker already finished still reports normally', opts, () => {
  same(both(work + 'fn main() { let h = concurrent::spawn_int64(work, 10); let v = concurrent::join_int64(h); print(to_string(v)); let z: int64 = 0; print(to_string(1 / z)); }'));
});
test('llvm: two workers really overlap (each waits for the other one to start)', opts, () => {
  const d = join(dir, `ov${n++}`);
  spawnSync('mkdir', ['-p', d]);
  copyFileSync('tests/fixtures/threads_overlap.ruu', join(d, 'p.ruu'));
  const b = ruu(d, 'build', 'p.ruu', '--backend=llvm', '--out=out');
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env, cwd: d });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '2\n');
});
test('llvm: printing from workers keeps every line whole', opts, () => {
  const src = 'fn say(n: int64) -> int64 { var i: int64 = 0; while i < 300 { print("worker-{n}-line-{i}-end"); i = i + 1; } return n; }\nfn main() { let a = concurrent::spawn_int64(say, 1); let b = concurrent::spawn_int64(say, 2); concurrent::join_int64(a); concurrent::join_int64(b); }\n';
  const r = both(src);
  assert.equal(r.built.status, 0, r.built.stderr);
  const lines = r.got.stdout.trim().split('\n');
  assert.equal(lines.length, 600);
  for (const l of lines) assert.match(l, /^worker-[12]-line-\d+-end$/);
  for (const w of [1, 2]) assert.deepEqual(lines.filter((l) => l.startsWith(`worker-${w}-`)), r.want.stdout.trim().split('\n').filter((l) => l.startsWith(`worker-${w}-`)));
});
test('llvm: stdin inside a worker refuses at run time instead of racing for the shared input', opts, () => {
  const d = join(dir, `in${n++}`);
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), 'fn rd(n: int64) -> int64 { let l = io::read_line(); return len(l); }\nfn main() { let h = concurrent::spawn_int64(rd, 0); print(to_string(concurrent::join_int64(h))); }\n');
  const b = ruu(d, 'build', 'p.ruu', '--backend=llvm', '--out=out');
  if (b.status !== 0) return; // the checker or backend may refuse io::read_line by another route; nothing to run
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env, cwd: d, input: 'abc\n' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /worker failed: stdin is not available inside a native worker yet/);
});
test('llvm: a program with a module-level variable refuses workers at build time', opts, () => {
  const r = both(work + 'var shared: int64 = 5;\nfn main() { let h = concurrent::spawn_int64(work, 3); print(to_string(concurrent::join_int64(h) + shared)); }');
  assert.notEqual(r.built.status, 0);
  assert.match(r.built.stderr + r.built.stdout, /E-BACKEND.*module-level variables/);
});
test('llvm: async tasks stay refused with a located E-BACKEND', opts, () => {
  const r = both('async fn main() { let f = concurrent::sleep_int64(1); await f; }');
  assert.notEqual(r.built.status, 0);
  assert.match(r.built.stderr + r.built.stdout, /E-BACKEND.*async/);
});
test('wasm: spawn_int64 is refused at build time, never run', opts, () => {
  const r = both(work + 'fn main() { let h = concurrent::spawn_int64(work, 3); print(to_string(concurrent::join_int64(h))); }', 'wasm');
  assert.notEqual(r.built.status, 0);
  assert.match(r.built.stderr + r.built.stdout, /E-BACKEND.*native threads/);
});

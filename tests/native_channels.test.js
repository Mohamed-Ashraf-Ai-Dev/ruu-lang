import test from 'node:test';
import assert from 'node:assert/strict';
import { stripWarnings } from './strip_warnings.mjs';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
// int64 channels, atomics and mutexes on --backend=llvm: same stdout, stderr and exit as `ruu run`.
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-nchan-'));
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
  // The interpreter prints the checker's warnings and a built binary cannot, so the warning blocks
  // come out of both sides; tests/warnings_stripped.test.js is the control for that drop.
  assert.equal(stripWarnings(r.got.stderr), stripWarnings(r.want.stderr));
}
// The producer below traps at whichever send_int64 call site it had reached when main closed the
// receiver: the first, p.ruu:1:61, if the close won the race, or the second, p.ruu:1:92, if the
// producer got its first send in before it. Measured with the same program and the schedule as the
// only variable: unperturbed the producer never wins and every run of both backends on both trees
// reads 1:61; with a spin between spawn and close so the producer runs first, both trees read 1:92.
// The column is therefore a function of who won the race, not of the tree, and pinning one of the
// two pins a scheduling accident. These two sites are the only ones possible for this program, so a
// column outside the set is a real change and must fail here rather than pass as "some column".
const TRAP_SITES = ['(at p.ruu:1:61)', '(at p.ruu:1:92)'];
// Replaces the one column the race decides with a fixed token. It fails when the stderr names
// neither site or both, so this cannot widen into accepting an unlisted column.
function normaliseTrapSite(stderr) {
  const hit = TRAP_SITES.filter((site) => stderr.includes(site));
  assert.equal(hit.length, 1, `expected exactly one of ${TRAP_SITES.join(' ')} in:\n${stderr}`);
  return stderr.replace(hit[0], '(at p.ruu:1:<SITE>)');
}

test("llvm: bounded FIFO with backpressure between a producer worker and main", opts, () => {
  const r = both("fn produce(s: SenderInt64) -> int64 {\n  var i: int64 = 0;\n  while i < 100 { concurrent::send_int64(s, i); i += 1; }\n  return i;\n}\nfn main() {\n  let (s, r) = concurrent::channel_int64(1);\n  let h = concurrent::spawn_sender_int64(produce, s);\n  var i: int64 = 0;\n  var sum: int64 = 0;\n  while i < 100 { let n = concurrent::recv_int64(&r); assert(n == i); sum += n; i += 1; }\n  concurrent::close_receiver(r);\n  print(to_string(sum));\n  print(to_string(concurrent::join_int64(h)));\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: the buffer drains after the sender closes, then recv traps on disconnect", opts, () => {
  const r = both("fn main() {\n  let (s, r) = concurrent::channel_int64(2);\n  concurrent::send_int64(&s, 42);\n  concurrent::close_sender(s);\n  print(to_string(concurrent::recv_int64(&r)));\n  concurrent::recv_int64(&r);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a worker trap closes its sender so a blocked recv traps", opts, () => {
  const r = both("fn fail(s: SenderInt64) -> int64 { assert(false); return 1; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(1);\n  let h = concurrent::spawn_sender_int64(fail, s);\n  concurrent::recv_int64(&r);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: closing the receiver wakes a blocked producer, which traps at join", opts, () => {
  const r = both("fn produce(s: SenderInt64) -> int64 { concurrent::send_int64(&s, 1); concurrent::send_int64(&s, 2); return 0; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(1);\n  let h = concurrent::spawn_sender_int64(produce, s);\n  concurrent::close_receiver(r);\n  concurrent::join_int64(h);\n}\n");
  // same()'s equality on the whole stderr would pin the one column the race decides, so compare
  // the status, the stdout and the full message with that column normalised: the assertion is that
  // both backends fail the same way, not which of the two sends got there first.
  assert.equal(r.built.status, 0, r.built.stderr + r.built.stdout);
  assert.equal(r.got.status, r.want.status, r.got.stderr);
  assert.equal(r.got.stdout, r.want.stdout);
  assert.equal(normaliseTrapSite(stripWarnings(r.got.stderr)), normaliseTrapSite(stripWarnings(r.want.stderr)));
});
test("llvm: channel capacity 0 traps", opts, () => {
  const r = both("fn main() { let (s, r) = concurrent::channel_int64(0); }\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: atomic and mutex increments from two threads are exact", opts, () => {
  const r = both("fn add(n: int64) -> int64 { return n + 1; }\nfn work(a: AtomicInt64) -> int64 { var i: int64 = 0; while i < 1000 { concurrent::atomic_add(&a, 1); i += 1; } return i; }\nfn lockwork(m: MutexInt64) -> int64 { var i: int64 = 0; while i < 1000 { concurrent::mutex_update(&m, add); i += 1; } return i; }\nfn main() {\n  let a = concurrent::atomic_int64(0);\n  let h = concurrent::spawn_atomic_int64(work, concurrent::clone_atomic(&a));\n  work(concurrent::clone_atomic(&a));\n  concurrent::join_int64(h);\n  print(to_string(concurrent::atomic_load(&a)));\n  let m = concurrent::mutex_int64(0);\n  let j = concurrent::spawn_mutex_int64(lockwork, concurrent::clone_mutex(&m));\n  lockwork(concurrent::clone_mutex(&m));\n  concurrent::join_int64(j);\n  print(to_string(concurrent::mutex_update(&m, add)));\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: atomic_add returns the old value and wraps at int64", opts, () => {
  const r = both("fn main() {\n  let a = concurrent::atomic_int64(9223372036854775807);\n  print(to_string(concurrent::atomic_add(&a, 1)));\n  print(to_string(concurrent::atomic_load(&a)));\n  concurrent::atomic_store(&a, 3);\n  print(to_string(concurrent::atomic_load(&a)));\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a trap in a mutex_update callback in a worker is a located worker failure", opts, () => {
  const r = both("fn fail(n: int64) -> int64 { return n + 1; }\nfn work(m: MutexInt64) -> int64 { return concurrent::mutex_update(&m, fail); }\nfn main() {\n  let m = concurrent::mutex_int64(9223372036854775807);\n  let h = concurrent::spawn_mutex_int64(work, concurrent::clone_mutex(&m));\n  concurrent::join_int64(h);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a mutex poisoned by a failing callback traps later access", opts, () => {
  const r = both("fn fail(n: int64) -> int64 { return n + 1; }\nfn keep(n: int64) -> int64 { return n; }\nfn work(m: MutexInt64) -> int64 { return concurrent::mutex_update(&m, fail); }\nfn main() {\n  let m = concurrent::mutex_int64(9223372036854775807);\n  let h = concurrent::spawn_mutex_int64(work, concurrent::clone_mutex(&m));\n  while true { concurrent::mutex_update(&m, keep); }\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: try_send, try_recv, clone_sender and counted close", opts, () => {
  const r = both("fn main() {\n  let (s, r) = concurrent::channel_int64(2);\n  let s2 = concurrent::clone_sender(&s);\n  print(to_string(concurrent::try_send_int64(&s, 1)));\n  print(to_string(concurrent::try_send_int64(&s2, 2)));\n  print(to_string(concurrent::try_send_int64(&s, 3)));\n  print(to_string(concurrent::try_recv_int64(&r) ?? -1));\n  print(to_string(concurrent::try_recv_int64(&r) ?? -1));\n  print(to_string(concurrent::try_recv_int64(&r) ?? -1));\n  concurrent::close_sender(s);\n  concurrent::close_sender(s2);\n  concurrent::try_recv_int64(&r);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: two producer workers on one channel, counted close, disconnect trap", opts, () => {
  const r = both("fn prod(s: SenderInt64) -> int64 { var i: int64 = 0; while i < 500 { concurrent::send_int64(&s, 1); i += 1; } return i; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(4);\n  let s2 = concurrent::clone_sender(&s);\n  let a = concurrent::spawn_sender_int64(prod, s);\n  let b = concurrent::spawn_sender_int64(prod, s2);\n  var sum: int64 = 0;\n  var go = true;\n  var n: int64 = 0;\n  while n < 1000 { sum += concurrent::recv_int64(&r); n += 1; }\n  print(to_string(sum));\n  print(to_string(concurrent::join_int64(a) + concurrent::join_int64(b)));\n  concurrent::recv_int64(&r);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a receiver moved into a worker, send after its exit traps", opts, () => {
  const r = both("fn cons(r: ReceiverInt64) -> int64 { var t: int64 = 0; var i: int64 = 0; while i < 50 { t += concurrent::recv_int64(&r); i += 1; } return t; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(3);\n  let h = concurrent::spawn_receiver_int64(cons, r);\n  var i: int64 = 0;\n  while i < 50 { concurrent::send_int64(&s, i); i += 1; }\n  print(to_string(concurrent::join_int64(h)));\n  concurrent::send_int64(&s, 1);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a trap in a nested mutex callback is re-wrapped like the interpreter", opts, () => {
  const r = both("fn inner(n: int64) -> int64 { return n + 1; }\nfn outer(n: int64) -> int64 { let m2 = concurrent::mutex_int64(9223372036854775807); return concurrent::mutex_update(&m2, inner); }\nfn main() {\n  let m = concurrent::mutex_int64(0);\n  concurrent::mutex_update(&m, outer);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: an assert failing inside a mutex_update callback on the main thread", opts, () => {
  const r = both("fn bad(n: int64) -> int64 { assert(n > 100); return n; }\nfn main() {\n  let m = concurrent::mutex_int64(5);\n  concurrent::mutex_update(&m, bad);\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test("llvm: a denied os::env in a channel worker is the os::denied trap at join", opts, () => {
  const r = both("fn g(s: SenderInt64) -> int64 { concurrent::send_int64(&s, 1); let v = os::env(\"HOME\") ?? \"\"; return 3; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(1);\n  let h = concurrent::spawn_sender_int64(g, s);\n  print(to_string(concurrent::recv_int64(&r)));\n  print(to_string(concurrent::join_int64(h)));\n}\n");
  // This is the one test where an llvm binary and the interpreter trap on the same capability,
  // and the sentence is lane-specific by design: a binary can only be fixed by a rebuild. Normalise
  // exactly that sentence and compare everything else, the join re-wrap included, byte for byte.
  //
  // The invariant same() enforces is worth keeping, but a lane-specific sentence will break it
  // again. The durable shape, for whoever rewrites this file: compare status and the located prefix
  // (file:line:col plus the error code) on every lane, and compare the full sentence only against
  // that lane's own expectation. Otherwise the next message that diverges by design breaks the
  // equality and someone weakens the comparison instead of fixing the message, which is how a test
  // stops testing. This normalisation is the minimal version of that until then.
  const norm = (s) => s.replace('this binary was built without the capability: rebuild with --cap=', 'run with --cap=');
  assert.equal(r.built.status, 0, r.built.stderr + r.built.stdout);
  assert.equal(r.got.status, r.want.status, r.got.stderr);
  assert.equal(r.got.stdout, r.want.stdout);
  assert.equal(norm(stripWarnings(r.got.stderr)), stripWarnings(r.want.stderr));
});
test("llvm: three producers x 20000 values and three mutex workers x 5000 updates", opts, () => {
  const r = both("fn prod(s: SenderInt64) -> int64 { var i: int64 = 0; while i < 20000 { concurrent::send_int64(&s, i); i += 1; } return i; }\nfn bump(n: int64) -> int64 { return n + 3; }\nfn mw(m: MutexInt64) -> int64 { var i: int64 = 0; while i < 5000 { concurrent::mutex_update(&m, bump); i += 1; } return i; }\nfn main() {\n  let (s, r) = concurrent::channel_int64(7);\n  let s2 = concurrent::clone_sender(&s);\n  let s3 = concurrent::clone_sender(&s);\n  let a = concurrent::spawn_sender_int64(prod, s);\n  let b = concurrent::spawn_sender_int64(prod, s2);\n  let c = concurrent::spawn_sender_int64(prod, s3);\n  var sum: int64 = 0; var n: int64 = 0;\n  while n < 60000 { sum += concurrent::recv_int64(&r); n += 1; }\n  print(to_string(sum));\n  concurrent::close_receiver(r);\n  print(to_string(concurrent::join_int64(a) + concurrent::join_int64(b) + concurrent::join_int64(c)));\n  let m = concurrent::mutex_int64(0);\n  let w1 = concurrent::spawn_mutex_int64(mw, concurrent::clone_mutex(&m));\n  let w2 = concurrent::spawn_mutex_int64(mw, concurrent::clone_mutex(&m));\n  let w3 = concurrent::spawn_mutex_int64(mw, concurrent::clone_mutex(&m));\n  concurrent::join_int64(w1); concurrent::join_int64(w2); concurrent::join_int64(w3);\n  print(to_string(concurrent::mutex_update(&m, bump)));\n}\n");
  same(r);
  assert.equal(r.got.status, r.want.status);
});
test('llvm: two workers rendezvous through an atomic, so they really overlap', opts, () => {
  const d = join(dir, 'overlap');
  spawnSync('mkdir', ['-p', d]);
  writeFileSync(join(d, 'p.ruu'), 'fn meet(a: AtomicInt64) -> int64 { concurrent::atomic_add(&a, 1); while concurrent::atomic_load(&a) < 2 { } return 7; }\nfn main() { let a = concurrent::atomic_int64(0); let x = concurrent::spawn_atomic_int64(meet, concurrent::clone_atomic(&a)); let y = concurrent::spawn_atomic_int64(meet, concurrent::clone_atomic(&a)); print(to_string(concurrent::join_int64(x) + concurrent::join_int64(y))); }\n');
  const b = ruu(d, 'build', 'p.ruu', '--backend=llvm', '--out=out');
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env, cwd: d, timeout: 20000 });
  assert.equal(r.status, 0, 'workers did not overlap: ' + r.stderr);
  assert.equal(r.stdout, '14\n');
});
test('llvm: a channel and an atomic are refused on wasm at build time', opts, () => {
  const r = both('fn main() { let (s, r) = concurrent::channel_int64(1); }', 'wasm');
  assert.notEqual(r.built.status, 0);
  assert.match(r.built.stderr + r.built.stdout, /E-BACKEND/);
});

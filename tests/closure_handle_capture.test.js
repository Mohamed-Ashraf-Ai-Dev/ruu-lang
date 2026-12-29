// A closure could not capture a concurrency handle at all: every closure that named one was refused
// with "closures cannot capture concurrency handles until consuming closures are implemented". That
// sentence covers two different situations and only one of them is a problem.
//
// A `move` closure OWNS a copy of each capture (docs/REFERENCE.md: `move` copies at the moment the
// closure is made), so a handle it captures is a copy of that handle: the same lock, the same queue,
// the same cell. Two calls on one copy are two uses of one handle, which is what a handle is for.
// The rule that refused it was written before the copy semantics were settled and never narrowed.
//
// A closure that is NOT `move` shares the capture cell instead, so one call can consume a handle and
// the next call can use it again - the one-join-per-handle rule cannot survive that. That stays
// refused, and so does a join handle inside a move closure, because a copy of a join handle is a
// second join of the same worker.
//
// The numbers below are the same on the interpreter, js and llvm, and wasm refuses the program at
// build time by name (it has no threads), which is the documented shape of every concurrency limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.handle-cap-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A move closure that captures a lock handle. Called twice, then the outer scope locks the same
// mutex: 1, 2, then 3 means one lock was shared, not a copy of the lock.
const MUTEX = `fn bump(x: int64) -> int64 { x + 1 }
fn main() {
  var m = concurrent::mutex_int64(0);
  let f = move || concurrent::mutex_update(&m, bump);
  print(to_string(f()));
  print(to_string(f()));
  print(to_string(concurrent::mutex_update(&m, bump)));
}
`;

// A move closure that captures a queue endpoint. Both sends must arrive on the one queue, in order.
const SENDER = `fn main() {
  let pair = concurrent::channel_int64(4);
  let tx = pair.0;
  let rx = pair.1;
  let f = move || concurrent::send_int64(&tx, 7);
  f();
  f();
  print(to_string(concurrent::recv_int64(&rx)));
  print(to_string(concurrent::recv_int64(&rx)));
}
`;

// The same shape without `move`: the capture is shared, so the handle can be consumed by one call
// and used by the next. Refused.
const REUSABLE = `fn bump(x: int64) -> int64 { x + 1 }
fn main() {
  var m = concurrent::mutex_int64(0);
  let f = || concurrent::mutex_update(&m, bump);
  print(to_string(f()));
}
`;

// A join handle in a move closure is a second join waiting to happen. Refused.
const JOIN = `fn work(n: int64) -> int64 { n * 2 }
fn main() {
  let h = concurrent::spawn_int64(work, 21);
  let f = move || concurrent::join_int64(h);
  print(to_string(f()));
}
`;

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

const run = (src) => {
  const p = write('prog.ruu', src);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  return r;
};

test('a move closure may capture a mutex handle and share the one lock', () => {
  const r = run(MUTEX);
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '1\n2\n3');
});

test('a move closure may capture a queue endpoint and share the one queue', () => {
  const r = run(SENDER);
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '7\n7');
});

for (const [backend, src, want] of [['js', MUTEX, '1\n2\n3'], ['llvm', MUTEX, '1\n2\n3'], ['js', SENDER, '7\n7'], ['llvm', SENDER, '7\n7']]) {
  test(`the captured handle is the same handle on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`p-${backend}-${want.length}.ruu`, src);
    const out = join(dir, `out-${backend}-${want.length}-${src === MUTEX ? 'm' : 's'}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), want);
  });
}

test('wasm refuses the same program by name, because it has no threads', () => {
  const p = write('p-wasm.ruu', MUTEX);
  const out = join(dir, 'out-wasm');
  const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=wasm', `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.notEqual(b.status, 0, 'wasm compiled a concurrent program');
  assert.match(b.stderr, /needs native threads/);
});

test('a reusable closure still cannot capture a concurrency handle, and the sentence says why', () => {
  const r = run(REUSABLE);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E0800\]: a reusable closure cannot capture a concurrency handle/);
  assert.match(r.stderr, /make it a move closure/);
  assert.match(r.stderr, /prog\.ruu:4:11/);
});

test('a move closure cannot capture a join handle, because a copy of one is a second join', () => {
  const r = run(JOIN);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E0800\]: a move closure cannot capture 'h': a copy of a join handle is a second join of the same worker/);
  assert.match(r.stderr, /prog\.ruu:4:16/);
});

// A WORKER CAN CARRY OWNED DATA, and the copy is what the test is about.
//
// Before this, `concurrent::spawn_vec_int64(work, v)` was refused twice - "worker must be a top-level
// fn(int64) -> int64" and "expected int64, found Vec<int64>" - so a worker could only be handed a
// scalar. Now it takes a Vec, and the worker gets its OWN copy: it pushes to that copy and the
// parent's Vec is unchanged.
//
// THE SECOND NUMBER IS THE ASSERTION. The worker pushes one element onto what it received and returns
// the length it sees (3); the parent then prints its own length, and 2 is the proof that the transfer
// copied. If the transfer shared instead, the worker's push would be in the parent's buffer and the
// line would read 3. Measured, not assumed: with the clone removed from the llvm spawn path the same
// program prints 3 and 3, because native threads share an address space.
//
// wasm refuses it by name, which is the answer rather than a gap: it has no native threads, and the
// refusal says so and names the backends that do have them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.spawn-owned-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const write = (name, src) => {
  const p = join(dir, name);
  writeFileSync(p, src);
  return p;
};

const PROGRAM = `fn work(v: Vec<int64>) -> int64 {
  var w = v;
  w.push(99);
  return w.len() as int64;
}
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(1);
  v.push(2);
  let h = concurrent::spawn_vec_int64(work, v);
  print(to_string(concurrent::join_int64(h)));
  print(to_string(v.len() as int64));
}
`;

// 3 is the worker's own copy after its push; 2 is the parent's Vec, unchanged.
const WANT = '3\n2';

test('a worker carries a Vec and mutates its own copy on the interpreter', () => {
  const p = write('w.ruu', PROGRAM);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), WANT);
});

for (const backend of ['js', 'llvm']) {
  test(`a worker carries a Vec and mutates its own copy on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const p = write(`w-${backend}.ruu`, PROGRAM);
    const out = join(dir, `out-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), WANT);
  });
}

test('wasm refuses a worker with an owned payload, and says why', () => {
  const p = write('w-wasm.ruu', PROGRAM);
  const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=wasm', `--out=${join(dir, 'out-wasm')}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /spawn_vec_int64 needs native threads/);
  assert.match(b.stderr, /js backend/);
});

// The other half of the feature: something that cannot cross is refused for its own reason, not by
// falling through to a type mismatch. A handle is a runtime object, not data.
test('a handle cannot travel to a worker, and the refusal names the handle', () => {
  const p = write('handle.ruu', `fn work(v: Vec<MutexInt64>) -> int64 {
  return 0;
}
fn main() {
  var v: Vec<MutexInt64> = Vec::new();
  v.push(concurrent::mutex_int64(0));
  let h = concurrent::spawn_vec_int64(work, v);
  print(to_string(concurrent::join_int64(h)));
}
`);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E0800/);
  assert.match(r.stderr, /cannot travel to a worker/);
  assert.match(r.stderr, /MutexInt64/);
  assert.match(r.stderr, /clone_mutex/);
});

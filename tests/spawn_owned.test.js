// A WORKER THAT CARRIES YOUR OWN VALUE.
//
// The concurrency surface was a family of builtins, one per payload type - spawn_int64,
// spawn_string, spawn_bytes, spawn_vec_int64 - so a user struct could never be a worker payload.
// `concurrent::spawn_owned(worker, x)` reads the payload type off the argument instead of off the
// builtin's name, and the worker is a top-level `fn(T) -> int64` where T is exactly that type.
//
// A TRANSFER COPIES, which is the design's own rule (ownership.js states it) and the thing this
// fixture measures rather than assumes: the worker mutates its own copy and the parent's value is
// untouched. Both halves are asserted, because a test that only checked the worker ran would pass
// on an implementation that handed the parent's block to the thread.
//
// What cannot travel is refused at the SPAWN SITE, naming the field: a function value cannot be
// revived on the other side, a handle is a runtime object rather than data, and a secret would be
// copied out of the type that guards it. The last case here is that refusal, because a payload that
// arrived half-built would fail inside the worker with nothing pointing at the spawn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(root, 'tests', '.spawn-owned-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const write = (name, src) => { const p = join(dir, name); writeFileSync(p, src); return p; };

const PROGRAM = `struct Bag { items: Vec<int64>, tag: int64 }

fn work(b: Bag) -> int64 {
  var mine = b;
  mine.items.push(99);
  return mine.items.len() as int64;
}

fn main() {
  var b: Bag = Bag { items: Vec::new(), tag: 1 };
  b.items.push(1);
  let h = concurrent::spawn_owned(work, b);
  print(to_string(concurrent::join_int64(h)));
  print(to_string(b.items.len()));
}
`;

const runInterp = (name, prog) => {
  const p = write(`${name}.ruu`, prog);
  return spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8', timeout: 120000, cwd: dir });
};

const buildRun = (backend, name, prog) => {
  if (backend === 'llvm' && !process.env.RUU_ZIG) {
    assert.fail(`llvm did not run: RUU_ZIG is not set, so this case would pass without testing the backend it names`);
  }
  const p = write(`${name}.ruu`, prog);
  const out = join(dir, `out-${name}-${backend}`);
  const b = spawnSync(process.execPath, [ruu, 'build', p, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.equal(b.status, 0, b.stderr);
  const cmd = backend === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
  return spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
};

test('a struct payload crosses, and the worker mutates its own copy', () => {
  const r = runInterp('owned', PROGRAM);
  assert.equal(r.stderr, '', r.stderr);
  assert.equal(r.status, 0, r.stderr);
  // 2: the worker's copy had one item and pushed one. 1: the parent's Vec is untouched.
  assert.equal(r.stdout.trim(), '2\n1');
});

for (const backend of ['js', 'llvm']) {
  test(`the same payload crosses on ${backend}`, () => {
    const r = buildRun(backend, 'owned', PROGRAM);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '2\n1');
  });
}

// THE FOURTH BACKEND REFUSES IT BY NAME, because wasm has no threads at all - and the refusal says
// which op, rather than "not supported".
test('wasm refuses the operation by name', () => {
  const p = write('owned-wasm.ruu', PROGRAM);
  const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=wasm', `--out=${join(dir, 'out-wasm')}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
  assert.notEqual(b.status, 0);
  assert.match(b.stderr, /concurrent::spawn_owned needs native threads: the wasm target refuses it/);
});

// A PAYLOAD THAT CANNOT BE COPIED IS REFUSED AT THE SPAWN, NAMING THE FIELD - all three shapes the
// walk claims, because a walk that refuses one and passes two is worse than no walk: the two that
// pass fail inside the worker with nothing pointing at the spawn.
const refusals = [
  ['a function value', 'fn-run.ruu', `struct Job { name: string, run: fn(int64) -> int64 }

fn work(j: Job) -> int64 { return 0; }

fn main() {
  let j: Job = Job { name: "x", run: |n: int64| n };
  let h = concurrent::spawn_owned(work, j);
  print(to_string(concurrent::join_int64(h)));
}
`, /fn-run\.ruu:7:41: error\[E0800\]: a Job cannot travel to a worker: its field 'run' is a function value/],
  ['a runtime handle', 'h-mutex.ruu', `struct Shared { m: MutexInt64, tag: int64 }

fn work(s: Shared) -> int64 { return s.tag; }

fn main() {
  let m = concurrent::mutex_int64(0);
  let s: Shared = Shared { m: m, tag: 1 };
  let h = concurrent::spawn_owned(work, s);
  print(to_string(concurrent::join_int64(h)));
}
`, /h-mutex\.ruu:8:41: error\[E0800\]: a Shared cannot travel to a worker: its field 'm' is 'MutexInt64', a runtime handle rather than data/],
  ['a secret', 's-key.ruu', `struct Keyed { key: secret, tag: int64 }

fn work(k: Keyed) -> int64 { return k.tag; }

fn main() {
  let s: Keyed = Keyed { key: crypto::secret_from_bytes(crypto::utf8("k")), tag: 1 };
  let h = concurrent::spawn_owned(work, s);
  print(to_string(concurrent::join_int64(h)));
}
`, /s-key\.ruu:7:41: error\[E0800\]: a Keyed cannot travel to a worker: its field 'key' is a 'secret'/],
];

for (const [what, name, prog, want] of refusals) {
  test(`a payload holding ${what} is refused at the spawn, naming the field`, () => {
    const r = runInterp(name.replace('.ruu', ''), prog);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, want);
    assert.doesNotMatch(r.stderr, /could not be cloned/);
  });
}

// THE SAME WALK ON AN INSTANTIATED GENERIC. `Holder<int64>` has its own entry in the struct table
// with the fields already resolved, while the template's fields still name the parameter - so a walk
// that read the template would miss every field and pass the payload through to fail in the worker.
test('the walk reads the instance, not the template: a generic payload holding a function is refused', () => {
  const prog = `struct Holder<T> { item: T, run: fn(int64) -> int64 }

fn work(h: Holder<int64>) -> int64 { return h.item; }

fn main() {
  let h: Holder<int64> = Holder { item: 1, run: |n: int64| n };
  let j = concurrent::spawn_owned(work, h);
  print(to_string(concurrent::join_int64(j)));
}
`;
  const r = runInterp('g-holder', prog);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /g-holder\.ruu:7:41: error\[E0800\]: a Holder<int64> cannot travel to a worker: its field 'run' is a function value/);
  assert.doesNotMatch(r.stderr, /could not be cloned/);
});

// A PAYLOAD THAT CANNOT BE COPIED IS REFUSED AT THE SPAWN, NAMING THE FIELD.

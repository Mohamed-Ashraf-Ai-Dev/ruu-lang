// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// AtomicBool and mutex_try_update: the interpreter, Node js and native llvm must print the same output and
// the same exit code and trap text for each program (wasm has no threads and refuses concurrent:: by name).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-bool-native-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 110000 });
const clean = (t) => t.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, '');
function runAll(name, src) {
  const file = join(dir, name + '.ruu');
  writeFileSync(file, src);
  const out = { interp: sh(process.execPath, ['bin/ruu.js', 'run', file]) };
  const j = sh(process.execPath, ['bin/ruu.js', 'build', file, '--backend=js', `--out=${join(dir, name + '-js')}`]);
  assert.equal(j.status, 0, j.stderr);
  out.js = sh(process.execPath, [join(dir, name + '-js', 'program.mjs')]);
  if (process.env.RUU_ZIG) {
    const l = sh(process.execPath, ['bin/ruu.js', 'build', file, '--backend=llvm', `--out=${join(dir, name + '-ll')}`]);
    assert.equal(l.status, 0, l.stderr);
    out.llvm = sh(join(dir, name + '-ll', 'program'), []);
  }
  return out;
}
function same(name, src, stdout, status, errRe) {
  test(name, () => {
    const all = runAll(name.replace(/\W+/g, '_'), src);
    for (const [b, r] of Object.entries(all)) {
      assert.equal(r.stdout, stdout, `${b} stdout`);
      assert.equal(r.status, status, `${b} exit code: ${clean(r.stderr)}`);
      if (errRe) assert.match(clean(r.stderr), errRe, `${b} stderr`);
      else assert.equal(clean(r.stderr), '', `${b} stderr`);
    }
  });
}

same('bool atomic load, store, swap and compare_swap return previous values',
  'fn main() { let a = concurrent::atomic_bool(false); print(to_string(concurrent::atomic_load_bool(a))); concurrent::atomic_store_bool(a, true); print(to_string(concurrent::atomic_swap_bool(a, false))); print(to_string(concurrent::atomic_compare_swap_bool(a, false, true))); print(to_string(concurrent::atomic_compare_swap_bool(a, false, false))); print(to_string(concurrent::atomic_load_bool(a))); }\n',
  'false\ntrue\nfalse\ntrue\ntrue\n', 0);

same('a cloned bool handle is shared with a worker',
  'fn flip(a: AtomicBool) -> int64 { concurrent::atomic_store_bool(a, true); return 1; }\nfn main() { let a = concurrent::atomic_bool(false); let c = concurrent::clone_atomic_bool(a); let h = concurrent::spawn_atomic_bool(flip, c); concurrent::join_int64(h); print(to_string(concurrent::atomic_load_bool(a))); }\n',
  'true\n', 0);

same('exactly one of many workers wins a compare_swap',
  'fn race(a: AtomicBool) -> int64 { if concurrent::atomic_compare_swap_bool(a, false, true) == false { return 1; } return 0; }\n' +
  'fn main() { let a = concurrent::atomic_bool(false); let h1 = concurrent::spawn_atomic_bool(race, concurrent::clone_atomic_bool(a)); let h2 = concurrent::spawn_atomic_bool(race, concurrent::clone_atomic_bool(a)); let h3 = concurrent::spawn_atomic_bool(race, concurrent::clone_atomic_bool(a)); let h4 = concurrent::spawn_atomic_bool(race, concurrent::clone_atomic_bool(a)); print(to_string(concurrent::join_int64(h1) + concurrent::join_int64(h2) + concurrent::join_int64(h3) + concurrent::join_int64(h4))); }\n',
  '1\n', 0);

same('mutex_try_update takes a free lock and returns the new value',
  'fn inc(n: int64) -> int64 { return n + 1; }\nfn main() { let m = concurrent::mutex_int64(5); print(to_string(concurrent::mutex_try_update(m, inc) ?? 0)); print(to_string(concurrent::mutex_update(m, inc))); }\n',
  '6\n7\n', 0);

same('mutex_try_update from inside its own callback gives none',
  'fn outer(n: int64) -> int64 { return n + 1; }\nfn main() { let m = concurrent::mutex_int64(1); print(to_string(concurrent::mutex_update(m, outer))); print(to_string(concurrent::mutex_try_update(m, outer) == none)); }\n',
  '2\nfalse\n', 0);

same('a failed try_update poisons the mutex',
  'fn bad(n: int64) -> int64 { assert(false); return n; }\nfn inc(n: int64) -> int64 { return n + 1; }\nfn main() { let m = concurrent::mutex_int64(1); concurrent::mutex_try_update(m, bad); print("x"); }\n',
  '', 1, /assert|failed/);

same('try_update on a poisoned mutex traps',
  'fn bad(n: int64) -> int64 { assert(false); return n; }\nfn inc(n: int64) -> int64 { return n + 1; }\nfn w(m: MutexInt64) -> int64 { concurrent::mutex_try_update(m, bad); return 0; }\n' +
  'fn main() { let m = concurrent::mutex_int64(1); let c = concurrent::clone_mutex(m); let h = concurrent::spawn_mutex_int64(w, c); let r = concurrent::join_int64(h); print("x"); }\n',
  '', 1, /worker failed|concurrency|assert/);

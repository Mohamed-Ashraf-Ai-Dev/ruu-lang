// The fixture beside this one covers a local that carries a parameter; this one covers a CALL that
// returns one. Same rule, one step further out: `fn g(p: &P) -> &P { let b: &P = p; return b; }` is a
// passthrough of parameter 0, so `put(o, g(p))` stores p.
//
// RED BEFORE THE FIX, and it is why this file exists: on f5672ba4 the program compiled, ran, and
// printed 139726168249872 where the source says 41, exit 0. The two-local fixture next door was
// already refused, so every test in the tree passed while this shape printed garbage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve('.');
const ruu = (...args) => spawnSync(process.execPath, [join(root, 'bin/ruu.js'), ...args], { encoding: 'utf8', cwd: join(root, 'tests/borrow_into_ref_param') });

test('a borrow that goes out through a return and into a container is refused', { timeout: 300000 }, () => {
  const r = ruu('check', 'return_local_binding.ruu');
  assert.notEqual(r.status, 0, 'return_local_binding.ruu was accepted: a call that returns a parameter is not being read as that parameter');
  const out = `${r.stdout}${r.stderr}`;
  assert.equal((out.match(/error\[E0703\]/g) ?? []).length, 1, `expected exactly one E0703, no cascade:\n${out}`);
  assert.match(out, /cannot hand a reference to 'p' to 'helper'/);
});

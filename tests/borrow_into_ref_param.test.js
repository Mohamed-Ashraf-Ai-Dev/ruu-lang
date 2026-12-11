// A borrow of this frame stored into a place reached through a reference parameter.
//
// The pass already refuses two destinations for a borrow of a frame-local: a return value (E0703)
// and a module var (E0703). The container route was open: `fn keep(p: P, out: &mut Vec<&P>) {
// out.push(&p); }` compiled, ran, and left the caller holding a reference into the callee's dead
// frame. On the llvm backend reading it back segfaults; the interpreter copies and prints the old
// value, so the two backends disagreed about an accepted program. The answer is to refuse it, not
// to make llvm match the interpreter.
//
// The rule: a method that writes through a reference parameter (or a local that copied one) may not
// take an argument that borrows this frame - a local, a by-value parameter, a field of either, or a
// temporary. Everything the callee owns is still allowed, and a borrow handed to a callee that only
// reads it is still allowed; those two are the controls that must stay green.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'tests/borrow_into_ref_param');
const ruu = (cmd, file) => spawnSync(process.execPath, ['bin/ruu.js', cmd, join(dir, file)], { cwd: root, encoding: 'utf8' });

const REFUSED = {
  'param_store.ruu': "cannot store a borrow of 'p' through 'out'",
  'local_store.ruu': "cannot store a borrow of 'q' through 'out'",
  'field_store.ruu': "cannot store a borrow of 'p' through 'out'",
  'alias_store.ruu': "cannot store a borrow of 'p' through 'w'",
};

for (const [file, message] of Object.entries(REFUSED)) {
  test(`${file}: a borrow of this frame is not stored through a reference parameter`, () => {
    const r = ruu('check', file);
    assert.notEqual(r.status, 0, `${file} must be refused: it leaves the caller a dangling borrow`);
    assert.match(r.stderr, /error\[E0703\]/);
    assert.ok(r.stderr.includes(message), `expected the message to name the place: ${message}\n${r.stderr}`);
  });
}

test('a container this frame owns still takes borrows of its own locals', () => {
  const r = ruu('run', 'own_container.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'inside 7 4.0\nlocal_only 7');
});

test('a borrow handed to a callee that only reads it is still accepted', () => {
  const r = ruu('run', 'reader_callee.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'read back 7');
});

test('the two destinations that were already refused still are', () => {
  for (const file of ['returned_store.ruu', 'module_var.ruu']) {
    const r = ruu('check', file);
    assert.notEqual(r.status, 0, `${file} must stay refused`);
    assert.match(r.stderr, /error\[E0703\]/);
  }
});

test('the hole this rule does not close: the borrow and the destination reach a helper together', () => {
  // Documented limit, not a licence. The pass does not follow a store through another function's
  // parameters, so `stash(&p, out)` is accepted and the llvm build reads freed memory. When that is
  // fixed this assertion fails, which is the point: the limit gets updated with the fix.
  const r = ruu('check', 'helper_store.ruu');
  assert.equal(r.status, 0, `helper_store.ruu is now refused - update this test and the limit it records:\n${r.stderr}`);
});

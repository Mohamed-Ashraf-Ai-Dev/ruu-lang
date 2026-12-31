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

test('a borrow that travels through a local still reaches the storing helper, and every backend refuses it', () => {
  // `let b: &P = &p; stash(b, out);` was ACCEPTED at 87963937f: the check asked whether the argument
  // names a parameter, and the argument here is a path to a local, so the parameter behind it was
  // never seen. The fix asks frameBorrow, which resolves the local back to the place it borrows.
  // E0703 is the shared front end, so all four backends must refuse with the same message and write
  // no artifact - if one of them differs, the rule is not where this test says it is.
  const lanes = [
    ['check', []],
    ['build', ['--backend=interpreted']],
    ['build', ['--backend=js']],
    ['build', ['--backend=wasm']],
    ['build', ['--backend=llvm']],
  ];
  for (const [cmd, flags] of lanes) {
    const r = spawnSync(process.execPath, ['bin/ruu.js', cmd, join(dir, 'through_local.ruu'), ...flags], { cwd: root, encoding: 'utf8' });
    const lane = `${cmd} ${flags.join(' ')}`.trim();
    assert.notEqual(r.status, 0, `${lane} accepted a borrow of a dead frame`);
    assert.match(r.stderr, /error\[E0703\]/, `${lane}: expected E0703\n${r.stderr}`);
    assert.match(r.stderr, /cannot hand a reference to 'p' to 'stash'/, `${lane}: the message must name the parameter and the callee\n${r.stderr}`);
  }
});

test('a borrow of a frame local that reaches the storing helper is refused, and the wrong answer cannot be produced', () => {
  // At 87963937f this compiled and llvm printed `read 1` where the interpreter printed `read 7`.
  // The refusal is the fix in the only sense that matters here: the program does not build, so the
  // wrong value is unreachable. Both shapes are here - the local itself and a field of it - because
  // the field version gave the right answer by luck and a differential would have called it clean.
  for (const file of ['local_through_helper.ruu', 'local_field_through_helper.ruu']) {
    const r = ruu('check', file);
    assert.notEqual(r.status, 0, `${file} must be refused: it hands a dead frame to the caller`);
    assert.match(r.stderr, /error\[E0703\]/, `${file}: expected E0703\n${r.stderr}`);
    assert.match(r.stderr, /borrows a place this call owns/, `${file}: the message must say why\n${r.stderr}`);
  }
});

test('the completion does not refuse a container this frame owns', () => {
  // The destination argument is a local Vec, not a reference parameter, so nothing outlives the
  // frame and the store is legal. This is the control that keeps the rule from widening.
  const r = ruu('run', 'own_container_helper.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'inside 7');
});

test('an aggregate built by a callee does not carry a reference out of the frame', () => {
  // At 2b926aaf0 this compiled and llvm printed an address where the interpreter printed 7. The
  // return-site rule saw a borrow written into a returned aggregate and not the same reference
  // coming back out of a callee; returnedRefParams is the set-valued summary that says which
  // parameters a function hands back inside its return value.
  const r = ruu('check', 'returned_holder.ruu');
  assert.notEqual(r.status, 0, 'returned_holder.ruu was accepted: the returned-ref summary is not refusing it');
  assert.match(r.stderr, /error\[E0703\]/);
  assert.match(r.stderr, /cannot return what 'make' builds from 'p'/, `the message must name the callee and the place\n${r.stderr}`);
});

test('an aggregate holding a reference the caller owns is still accepted', () => {
  const r = ruu('run', 'returned_holder_caller_owned.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'read 7');
});

test('the two destinations that were already refused still are', () => {
  for (const file of ['returned_store.ruu', 'module_var.ruu']) {
    const r = ruu('check', file);
    assert.notEqual(r.status, 0, `${file} must stay refused`);
    assert.match(r.stderr, /error\[E0703\]/);
  }
});

test('the hole this rule did not close, now closed: the borrow and the destination reach a helper together', () => {
  // This test used to assert status 0 and say so: the pass did not follow a store through another
  // function's parameters, so `stash(&p, out)` was accepted and the llvm build read freed memory
  // (140611283842624 where the interpreter printed 7). The fixed point over which reference
  // parameters a function stores now follows it, and a local bound from a parameter carries that
  // parameter's provenance, so the refusal happens at the hand-off in the frame that owns the value.
  const r = ruu('check', 'helper_store.ruu');
  assert.notEqual(r.status, 0, 'helper_store.ruu was accepted: the fixed point is not refusing the helper shape');
  const out = `${r.stdout}${r.stderr}`;
  assert.equal((out.match(/error\[E0703\]/g) ?? []).length, 1, `expected exactly one E0703, no cascade:\n${out}`);
  assert.match(out, /cannot hand a reference to 'p' to 'stash'/);
});

test('a borrow bound to a local before it is handed on is still a borrow of the frame it came from', () => {
  // Without provenance in the fixed point this compiled on main and on every branch, and llvm printed
  // 140702134556176 where the source says 41. `let b = p` makes b the parameter, so the store of b
  // through put() is a store of the parameter, and the caller can be refused at the hand-off.
  const r = ruu('check', 'helper_local_binding.ruu');
  assert.notEqual(r.status, 0, 'helper_local_binding.ruu was accepted: provenance is not reaching the summary');
  const out = `${r.stdout}${r.stderr}`;
  assert.equal((out.match(/error\[E0703\]/g) ?? []).length, 1, `expected exactly one E0703, no cascade:\n${out}`);
  assert.match(out, /cannot hand a reference to 'p' to 'helper'/);
});

test('a loop-body local stored in a container declared outside the loop is refused', () => {
  // The destination is a LOCAL, so the storing-parameter rule never asks about it: it refuses a store
  // into a container the caller owns. The origin is a local declared in the loop body, so it dies at
  // the end of every iteration while `out` lives to the end of the frame. At 2b926aaf0 that compiled
  // with no diagnostic and llvm printed `4 4 4 4 4` where the interpreter printed `0 1 2 3 4`, because
  // every element held the same pointer into the one loop-body slot.
  // The refusal fires at the STORE rather than at a later read, because a program that holds a
  // dangling pointer is broken whether or not it has looked at it yet: the same loop with the element
  // read inside the iteration and never after is refused too, and that flip is intended.
  const r = ruu('check', 'loop_body_store.ruu');
  assert.notEqual(r.status, 0, 'loop_body_store.ruu was accepted: a loop-body local is being stored in a longer-lived container');
  const err = r.stderr;
  assert.equal((err.match(/error\[E0707\]/g) ?? []).length, 1, `expected exactly one E0707 on stderr, no cascade:\n${err}`);
  assert.match(err, /borrows 'q', which died at the end of its block/);
});

test('the same store is accepted while the element is read inside the block', () => {
  // THE CONTROL THAT PINS WHERE THE RULE FIRES. The store is identical to loop_body_store.ruu's; the
  // element is read inside the iteration, so the container is read while the place it borrows is
  // still alive, and nothing is refused. A rule that refused at the STORE would refuse this too, and
  // it is legal by the pass's own design: the refusal belongs where the dead value is used.
  const r = ruu('run', 'loop_body_read_inside.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'same 0\nsame 1\nsame 2');
});

test('the same loop over a place that outlives it is still accepted and still right', () => {
  // The control. The rule is keyed on the ORIGIN's block ending inside the CONTAINER's block, not on
  // "a borrow pushed in a loop": here the borrowed place lives in `ps`, declared outside the loop, so
  // it outlives every iteration and the store is legal.
  const r = ruu('run', 'loop_from_vec.ruu');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'a 0 b 1 c 2');
});

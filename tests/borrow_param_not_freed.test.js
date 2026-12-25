// A parameter that a borrow of it is BOUND to in the callee's body is not freed at the exit.
//
// paramBorrowsCleared decides whether a borrow vetoes the exit free of an owned parameter, and it
// used to count only borrows written as call arguments: the branch for every other borrow was an
// empty block with a comment on it. So a body with one cleared call borrow and one bound borrow
// answered "cleared" and the parameter was freed while the binding still pointed into it.
//
// No program can read the binding after the return today (Ruu has no reference that outlives the
// frame), so this is a leak and not a crash. It is pinned at the IR level because the defect is a
// decision, not an observation: the callee must not emit ruu_rt_vec_free for that parameter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-borrowparamkept-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// peek only reads through its borrow, so its borrow is cleared; q is a borrow that is not a call
// argument. Before the fix the callee freed v and the binding dangled; the value printed was still
// right, which is why only the IR can see this.
const SRC = `fn peek(x: &Vec<int64>) -> int64 { return x[0]; }
fn take(v: Vec<int64>) {
  let a = peek(&v);
  let q = &v;
  print(to_string(a + q[0]));
}
fn main() {
  var v: Vec<int64> = Vec::new();
  v.push(3);
  take(v);
}`;

test('llvm: a bound borrow of a parameter vetoes the exit free of that parameter', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const file = join(dir, 'bound_borrow.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'bound_borrow');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const take = ir.slice(ir.indexOf('define void @ruuf_take'), ir.indexOf('define void @ruuf_main'));
  assert.ok(take.length > 0, 'the callee was emitted');
  assert.equal(/ruu_rt_vec_free/.test(take), false,
    'the callee must not free a parameter a borrow of it is bound to');
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '165' } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '6');
});

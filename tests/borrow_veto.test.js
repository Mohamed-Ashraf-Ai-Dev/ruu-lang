// The borrow veto, refined twice, and the four ways it must still say no.
//
// A local Vec may be freed at the end of its block when the only thing done with it is a borrow
// handed to a callee that provably keeps nothing. That proof used to refuse two shapes it could
// answer, and each refusal cost a 24-byte Vec header per call:
//
//  1. a borrow of a PART of the value - `&v[i]` - was refused outright, because only the whole
//     borrow was carried through the walk. A part borrow is a pointer into the same buffer, so it
//     is cleared by the same question asked about the callee's parameter.
//  2. a call CYCLE was refused: kitdraw::draw forwards `imgs` to a recursive draw_into, and the
//     walk answered "not proven" for the recursion itself. A recursion is not a way out of the
//     function - it asks the same question again with the same argument - so a cycle assumes
//     itself, exactly as the field-mode walk already did.
//
// Measured on the kitweb redraw harness (native, host x86_64-linux, mtrack_live, 15 and 45 frames,
// release): 953.00 blocks / 5,167,847.00 B per redraw before, 952.00 blocks / 5,167,823.00 B after.
// One block and 24 bytes, which is the empty Vec<comp::Img> the page lends to kitdraw::draw.
//
// The parent's third negative control - "the callee stores the parameter's address in a global" -
// CANNOT BE WRITTEN IN THIS LANGUAGE TODAY, which is a stronger fact than a control that exists: the
// checker rejects storing a reference into a place reached through a reference (E0707, "the borrow
// would outlive this call"), so no Ruu program can hand a pointer out that way. What stands in its
// place is a hand-off chain that ends in a return, which exercises the same transitivity.
//
// The negatives are the point of the file. Freeing a buffer a callee still points into corrupts
// memory, and it does not crash often enough to notice, so each of these is checked in the emitted
// IR: the free must not be there at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-borrowveto-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};
const vecFrees = (out) => (readFileSync(join(out, 'program.ll'), 'utf8').match(/call void @ruu_rt_vec_free/g) ?? []).length;
const run = (out) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  return r.stdout.trim();
};

// One empty Vec<P>, lent to `call`, inside a loop. `prelude` declares whatever the callee needs.
const PROGRAM = (prelude, call) => `struct P { a: int64, b: int64 }
${prelude}
fn main() {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 1000 {
    let v: Vec<P> = Vec::new();
    acc = acc + ${call};
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

const skipNoZig = (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return true; }
  return false;
};

test('llvm: a borrow of an element is cleared when the callee keeps nothing', (t) => {
  if (skipNoZig(t)) return;
  const out = build(PROGRAM(`fn touch(p: &P) -> int64 {
  return (p.a);
}
fn draw(v: &Vec<P>) -> int64 {
  if v.len() == 0 { return 0; }
  return touch(&v[0]);
}`, 'draw(&v)'), 'elem');
  assert.equal(vecFrees(out), 1, 'the empty Vec must be freed when the only borrow is an element the callee does not keep');
  assert.equal(run(out), 'acc 0');
});

test('llvm: a borrow forwarded through a call cycle is cleared', (t) => {
  if (skipNoZig(t)) return;
  // draw_into's shape: the borrow goes into a recursive function that also takes an element borrow.
  const out = build(PROGRAM(`fn touch(p: &P) -> int64 {
  return (p.a);
}
fn walk_in(v: &Vec<P>, k: uint64) -> int64 {
  if k >= v.len() { return 0; }
  return touch(&v[k]) + walk_in(v, k + 1);
}
fn draw(v: &Vec<P>) -> int64 {
  return walk_in(v, 0);
}`, 'draw(&v)'), 'cycle');
  assert.equal(vecFrees(out), 1, 'a call cycle is not a way out, so the borrow is still cleared');
});

test('llvm: a hand-off chain that ends in a return still vetoes', (t) => {
  if (skipNoZig(t)) return;
  // The borrow is passed on twice and only then handed out. The walk is transitive, so the veto has
  // to reach the end of the chain: a store of a reference through a reference is rejected by the
  // checker (E0707), so a returned pointer is the escape this proof has to catch.
  const out = build(PROGRAM(`fn keep(v: &Vec<P>) -> &P {
  return &v[0];
}
fn hop(v: &Vec<P>) -> &P {
  return keep(v);
}
fn draw(v: &Vec<P>) -> int64 {
  return (hop(v).a);
}`, 'draw(&v)'), 'chain');
  assert.equal(vecFrees(out), 0, 'a pointer handed out at the end of a chain keeps the buffer alive');
});

test('llvm: a callee that returns the pointer still vetoes', (t) => {
  if (skipNoZig(t)) return;
  const out = build(PROGRAM(`fn keep(v: &Vec<P>) -> &P {
  return &v[0];
}
fn draw(v: &Vec<P>) -> int64 {
  let p = keep(v);
  return (p.a);
}`, 'draw(&v)'), 'returns');
  assert.equal(vecFrees(out), 0, 'a callee that returns the pointer must keep the buffer alive');
});

test('llvm: a callee that returns a borrow of it still vetoes', (t) => {
  if (skipNoZig(t)) return;
  const out = build(PROGRAM(`fn keep(v: &Vec<P>) -> &int64 {
  return &v[0].a;
}
fn draw(v: &Vec<P>) -> int64 {
  return *(keep(v));
}`, 'draw(&v)'), 'returnsborrow');
  assert.equal(vecFrees(out), 0, 'a callee that returns a borrow into the buffer must keep it alive');
});

test('llvm: a recursive callee that hands the pointer out still vetoes', (t) => {
  if (skipNoZig(t)) return;
  // The cycle assumption must not launder a return that happens deeper in the same cycle.
  const out = build(PROGRAM(`fn keep(v: &Vec<P>, k: uint64) -> &P {
  if k >= v.len() { return &v[0]; }
  return keep(v, k + 1);
}
fn draw(v: &Vec<P>) -> int64 {
  return (keep(v, 0).a);
}`, 'draw(&v)'), 'recstore');
  assert.equal(vecFrees(out), 0, 'a return anywhere in the cycle vetoes the whole cycle');
});

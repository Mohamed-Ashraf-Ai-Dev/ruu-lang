// A by-value struct parameter that the body BORROWS used to be copied and never freed: the callee owns
// its private copy, and the borrow vetoed the copy's exit free with a blunter question than the one the
// drop analysis had already answered.
//
// The two answers disagreed inside one compiler. `borrowClearedAt(g, 'read', 0)` returns true - the
// callee provably keeps nothing of the borrow - and that is the same predicate that admitted the
// parameter into dropStructParams. But emitExitFrees asked `is this name borrowed at all`, and the
// struct-parameter push never set borrowCleared, so the mere existence of `&p` suppressed the free.
// The second half is the field list: ownedStructFieldFreesFromType was called without its borrowCleared
// argument, so it returned no fields and the two array blocks would have been orphaned even with the
// free switched on - 1 of 3 blocks, a fixture reading 2.00 instead of 0.00.
//
// The control is a callee that KEEPS the borrow: its parameter's copy must still be leaked rather than
// freed, because the value the borrow points into is still live when the frame ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-byvalborrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const P = `struct P { n: int64, xs: [float64; 8], ys: [float64; 8] }
fn empty_poly() -> P { return P { n: 0, xs: [0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0], ys: [0.0,0.0,0.0,0.0,0.0,0.0,0.0,0.0] }; }
`;
const MAIN = `
fn main() -> Result<()> {
  let args = os::args();
  let rounds = string::parse_int(args[0])? as int32;
  var acc: float64 = 0.0;
  var i: int32 = 0;
  while i < rounds { let x = empty_poly(); acc = acc + take_ref(x); i += 1; }
  if acc > 1000000.0 { print("never"); }
  print("done " + to_string(rounds));
  return core::ok(());
}`;

let n = 0;
const build = (src) => {
  n += 1;
  const file = join(dir, `b${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `o${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return readFileSync(join(out, 'program.ll'), 'utf8');
};
const freesIn = (ir, fn) => {
  const m = new RegExp(`define [^@]*@${fn}\\([\\s\\S]*?\\n\\}`).exec(ir);
  assert.ok(m, `${fn} must be in the module`);
  return (m[0].match(/call void @ruu_rt_free/g) ?? []).length;
};
const skipNoZig = (t) => { if (!getBackend('llvm').available()) t.skip('llvm backend unavailable'); };

// THE FIX: the callee frees its private copy - the struct block and both array fields.
test('a borrowed by-value struct parameter is freed at the callee exit', (t) => {
  skipNoZig(t);
  const ir = build(`${P}
fn read(q: &P) -> float64 { return q.n as float64; }
fn take_ref(p: P) -> float64 { return read(&p); }
${MAIN}`);
  assert.equal(freesIn(ir, 'ruuf_take_ref'), 3, 'the copy is the struct block plus one per array field');
});

// THE CONTROL: a callee that keeps the borrow must still leak its copy. If this ever frees, the fix
// stopped asking the callee's own body and started asking "is it borrowed", which is the bug.
test('a callee that keeps the borrow still does not free its copy', (t) => {
  skipNoZig(t);
  const ir = build(`${P}
fn id(p: &P) -> &P { return p; }
fn take_ref(p: P) -> float64 { let r = id(&p); return r.n as float64; }
${MAIN}`);
  assert.equal(freesIn(ir, 'ruuf_take_ref'), 0);
});

// The program's own output, asserted beside the IR, so a free that corrupts the value is caught.
test('the value read through the borrowed parameter is still correct', (t) => {
  skipNoZig(t);
  const src = `${P}
fn read(q: &P) -> float64 { return q.n as float64; }
fn take_ref(p: P) -> float64 { return read(&p) + 7.0; }
${MAIN}`;
  n += 1;
  const file = join(dir, `v${n}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, `v${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), ['3'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'done 3');
});

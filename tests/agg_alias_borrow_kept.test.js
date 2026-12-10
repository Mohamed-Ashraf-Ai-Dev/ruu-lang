// The other direction of the borrowed-binding free, and the one that matters more: a callee that
// KEEPS the borrow must leave the binding's copy alone.
//
// `let p = v[i]` deep-copies the element, and the binding frees that copy at the end of its block
// when nothing carries it out. Passing `&p` to a callee is cleared only when borrowClearedAt
// proves that callee keeps nothing (nonRetainingBorrowParam). Here the callee returns the pointer,
// which is the plainest way to keep it, so borrowClearedAt must answer false and the copy must be
// retained. A wrong `true` is a use-after-free - the free fires while the returned reference is
// still live - and the physics bench would never show it, because the physics code does not do
// this. So this test asserts the retention that the refusal produces.
//
// It is written to fail if borrowClearedAt is ever made to answer true unconditionally: the block
// is then freed each iteration, the run stops retaining, and the growth assertion goes red.
//
// The measurement is the allocation count, not retention-as-a-peak: tools/leak/mtrack_live.c counts
// the blocks outstanding at exit, so the retention this control exists for is one block of 32 bytes
// per iteration and can be stated exactly. It used to assert peak RSS grew by more than 4096 kB over
// 400,000 bindings; a high-water mark cannot say how many blocks are outstanding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-aggaliasborrowkept-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// keep() returns its argument, so the pointer leaves the call and outlives it.
const SRC = `struct P { a: int64, b: float64, c: int64, d: int64 }
fn keep(p: &P) -> &P { return p; }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var v: Vec<P> = Vec::new();
  var k: int64 = 0;
  while k < 8 { v.push(P { a: k, b: 1.0, c: k, d: k }); k += 1; }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let p = v[(i % 8) as uint64];
    let r = keep(&p);
    acc = acc + r.a + r.c + r.d;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;
const file = join(dir, 'agg_alias_borrow_kept.ruu');
writeFileSync(file, SRC);

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, arg, so) => {
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

test('llvm: a callee that keeps the borrow keeps the binding alive', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');

  // The values must not move, and the run must not crash: a wrong free here is a use-after-free.
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'acc 420000');

  const so = shim();
  // Both counts carry six-digit arguments, so the argument strings the program parses are the same
  // size in both runs and the byte totals are comparable as well as the block counts.
  const few = live(bin, '200000', so);
  const many = live(bin, '400000', so);
  assert.equal(few.out, 'acc 2100000\n', 'the 200,000-binding loop must actually run');
  assert.equal(many.out, 'acc 4200000\n', 'the 400,000-binding loop must actually run');
  // The refusal is the safe direction: the binding keeps its copy because the callee can still reach
  // it after the block ends. 200,000 further bindings is 200,000 more 32-byte blocks outstanding,
  // and a run that frees the copy under the callee reads zero growth here - which is the bug this
  // test exists to catch, so the growth is asserted, not merely bounded.
  console.log(`blocks: ${few.blocks} at 200000, ${many.blocks} at 400000 (${((many.blocks - few.blocks) / 200000).toFixed(3)} per iteration); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks - few.blocks, 200000, `200,000 further bindings retained ${many.blocks - few.blocks} blocks, not one 32-byte copy each`);
  assert.equal(many.bytes - few.bytes, 200000 * 32, `200,000 further bindings retained ${many.bytes - few.bytes} B, not ${200000 * 32}`);
});

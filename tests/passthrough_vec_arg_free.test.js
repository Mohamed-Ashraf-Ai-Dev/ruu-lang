// The Vec half of the passthrough rule: a callee that hands a by-value Vec parameter straight back
// gives the caller's buffer back, so the caller frees it - once.
//
// `let w = vv[i]` copies the element Vec, and `let t = keepv(w)` with
// `fn keepv(v: Vec<float64>) -> Vec<float64> { return v }` used to leak one block per call: the front
// end marks the argument $owned, the caller's read proof treated that as a transfer and refused the
// free, and the callee-side passthrough proof kept the callee out of dropStructParams, so the callee
// freed nothing. Measured before this rule: 20,010 allocations and 1 free over 20,000 iterations,
// one block retained per call.
//
// The rule is the struct rule, not a copy of it: passthroughParamReturn's parameter test accepts a
// by-value aggregate (a struct or a Vec of scalars) and each type keeps its own free emitter on the
// caller's side - ruu_rt_free plus field blocks for a struct, vec_free for a Vec. This test pins the
// Vec side: the run must not abort under MALLOC_CHECK_=3 and MALLOC_PERTURB_=165 (the caller frees
// the block, so a callee that also freed it would be a double free) and it must not retain, counted
// in blocks and bytes at exit by tools/leak/mtrack_live.c at 200,000 and at 400,000 copies. It used
// to assert peak RSS grew by less than 4096 kB over 400,000 copies; the count is what the leak is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-passthroughvec-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

const SRC = `fn keepv(v: Vec<float64>) -> Vec<float64> { return v; }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var vv: Vec<Vec<float64>> = Vec::new();
  var k: int64 = 0;
  while k < 8 {
    var inner: Vec<float64> = Vec::new();
    var j: int64 = 0;
    while j < 8 {
      inner.push((j as float64) + 1.0);
      j += 1;
    }
    vv.push(inner);
    k += 1;
  }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let w = vv[(i % 8) as uint64];
    let t = keepv(w);
    acc = acc + (t[0] as int64) + (t[7] as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, arg, so) => {
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, ...HARD } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

test('llvm: a callee that returns a by-value Vec parameter lets the caller free it once', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const file = join(dir, 'keptv.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');

  // Every inner Vec holds 1.0..8.0, so each iteration adds 1 + 8.
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 360000');

  const so = shim();
  // Six-digit arguments in both runs, so the parsed argument strings are the same size and the byte
  // totals are comparable as well as the block counts.
  const few = live(bin, '200000', so);
  const many = live(bin, '400000', so);
  assert.equal(few.out, 'acc 1800000\n', 'the 200,000-copy loop must actually run');
  assert.equal(many.out, 'acc 3600000\n', 'the 400,000-copy loop must actually run');
  console.log(`blocks: ${few.blocks} at 200000, ${many.blocks} at 400000 (${((many.blocks - few.blocks) / 200000).toFixed(3)} per copy); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `the caller still leaks the Vec the callee handed back: ${many.blocks} blocks outstanding after 400,000 copies, ${few.blocks} after 200,000`);
  assert.equal(many.bytes, few.bytes, `the caller still leaks the Vec the callee handed back: ${many.bytes} B outstanding after 400,000 copies, ${few.bytes} B after 200,000`);
});

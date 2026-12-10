// A callee that hands its by-value parameter straight back must keep it, and the caller must still
// free the block it allocated for that call - once.
//
// `fn keep(s: S) -> S { return s; }` returns the value it was given, so the by-value parameter rule
// refuses it (a callee that returns its parameter would free the block it just handed back) and the
// callee frees nothing. The front end still marks the argument $owned, because the last use of the
// local is the call, so the call site passes the block instead of copying it. Nothing in the callee
// frees it and nothing in the caller freed it either: one struct block plus its array field per
// call, 88,908 kB over 400,000 copies. The $owned veto and the passthrough proof were disagreeing
// about who owned that block.
//
// They agree now: a passthrough argument is a read, so the caller keeps the block and frees it at
// the end of its block. This test pins both halves at once:
//   * the values must be the returned copy's and the run must not abort under MALLOC_CHECK_=3 and
//     MALLOC_PERTURB_=165 - the caller frees the block, so a callee that also freed it would be a
//     double free and abort loudly here;
//   * the run must not retain, which is the caller-side defect above being gone - counted in blocks
//     and bytes at exit by tools/leak/mtrack_live.c, at 200,000 and at 400,000 copies, rather than
//     as a peak RSS reading under a 4096 kB bound.
// Proved by forcing the rule: with passthroughArg made to accept any by-value aggregate argument, a
// callee that DROPS its parameter gets that block freed twice - the caller's new free plus the
// callee's own - and the run dies with SIGSEGV (measured on the moved shape in
// drop_struct_param_fields.test.js). The gate is load-bearing, not decorative.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-dropstructkept-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

const SRC = `struct S { a: int64, pts: [float64; 8] }
fn keep(s: S) -> S { return s; }
fn main() {
  let args = os::args();
  var n: int64 = 40000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  var v: Vec<S> = Vec::new();
  var k: int64 = 0;
  while k < 8 {
    let pts: [float64; 8] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
    v.push(S { a: k, pts: pts });
    k += 1;
  }
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let s = v[(i % 8) as uint64];
    let t = keep(s);
    acc = acc + t.a + (t.pts[0] as int64) + (t.pts[7] as int64);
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

test('llvm: a callee that returns its parameter keeps it and the caller still frees its own block', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const file = join(dir, 'kept.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');

  // acc = sum over i<n of (a + 1 + 8), a = i % 8: 140000 + 9*40000.
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
  assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 500000');

  const so = shim();
  // Six-digit arguments in both runs, so the parsed argument strings are the same size and the byte
  // totals are comparable as well as the block counts.
  const few = live(bin, '200000', so);
  const many = live(bin, '400000', so);
  assert.equal(few.out, 'acc 2500000\n', 'the 200,000-copy loop must actually run');
  assert.equal(many.out, 'acc 5000000\n', 'the 400,000-copy loop must actually run');
  console.log(`blocks: ${few.blocks} at 200000, ${many.blocks} at 400000 (${((many.blocks - few.blocks) / 200000).toFixed(3)} per copy); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `the caller still leaks the block the callee handed back: ${many.blocks} blocks outstanding after 400,000 copies, ${few.blocks} after 200,000`);
  assert.equal(many.bytes, few.bytes, `the caller still leaks the block the callee handed back: ${many.bytes} B outstanding after 400,000 copies, ${few.bytes} B after 200,000`);
});

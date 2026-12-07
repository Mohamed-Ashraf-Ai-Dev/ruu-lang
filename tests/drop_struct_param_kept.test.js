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
//   * the run must not grow, which is the caller-side defect above being gone.
// Proved by forcing the rule: with passthroughArg made to accept any by-value aggregate argument, a
// callee that DROPS its parameter gets that block freed twice - the caller's new free plus the
// callee's own - and the run dies with SIGSEGV (measured on the moved shape in
// drop_struct_param_fields.test.js). The gate is load-bearing, not decorative.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

const peakRssKb = (bin, arg) => new Promise((resolve, reject) => {
  const p = spawn(bin, [arg], { stdio: 'ignore', env: HARD });
  let peak = 0;
  const tick = setInterval(() => {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8'));
      if (m) peak = Math.max(peak, Number(m[1]));
    } catch { /* the process is gone, or /proc is not this kind of system */ }
  }, 2);
  p.on('error', (e) => { clearInterval(tick); reject(e); });
  p.on('exit', (code) => { clearInterval(tick); resolve({ code, peak }); });
});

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

  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  assert.ok(many.peak - base.peak < 4096, `the caller still leaks the block the callee handed back: ${many.peak - base.peak} kB retained over 400,000 copies`);
});

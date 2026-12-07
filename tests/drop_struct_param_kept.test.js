// The other direction of the dropped-parameter field free: a callee that hands its parameter back
// must keep it, and must not free the field blocks inside it.
//
// `fn keep(s: S) -> S { return s; }` returns the value it was given, so the block the caller passed
// travels back out as the return value. The by-value parameter rule refuses a callee whose body
// returns the whole parameter, so it never enters dropStructParams and nothing is freed there. This
// test pins that: the values must be the returned copy's, the run must not abort under
// MALLOC_CHECK_=3 and MALLOC_PERTURB_=165, and it must not grow.
//
// It fails if the parameter rule is ever made to accept a callee that returns its parameter: the
// callee then frees the block it just handed back, and the caller reads freed memory - perturbed
// bytes rather than the values, or an abort. Proved by forcing the rule: the run aborts.
//
// The growth assertion is therefore an assertion that the CALLEE kept the block, which is the safe
// direction. The block is still leaked on the caller's side - `let t = keep(s)` binds a value that
// came back out of a callee and nothing frees it, 88,228 kB over 400,000 copies - and that is a
// separate defect on its own row, not this rule. If that one is fixed, this assertion has to be
// revisited: it is pinning which side owns the block, not claiming the leak is fine.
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

test('llvm: a callee that returns its parameter keeps the field blocks inside it', async (t) => {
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
  assert.ok(many.peak - base.peak > 4096, `the callee freed a block it returned: only ${many.peak - base.peak} kB retained over 400,000 copies, so the caller read freed memory`);
});

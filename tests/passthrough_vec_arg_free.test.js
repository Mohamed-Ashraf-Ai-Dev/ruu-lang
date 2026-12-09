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
// the block, so a callee that also freed it would be a double free) and it must not grow.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  assert.ok(many.peak - base.peak < 4096, `the caller still leaks the Vec the callee handed back: ${many.peak - base.peak} kB retained over 400,000 copies`);
});

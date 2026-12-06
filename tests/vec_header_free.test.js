// A Vec that is constructed and dropped must not leak its own block, whatever element type it
// was declared with. The 24-byte header is one allocation with no elements in it, so nothing
// about what the Vec might have held can change whether its block may be freed - but the gate
// in FnGen.markFreeLets asked `vecOfScalar(element)` first, so a Vec of structs that was never
// even pushed leaked 24 bytes every time it fell out of scope.
//
// The check is retention: construct and drop the Vec 200,000 times and require peak RSS not to
// grow with the count. A Vec<int64> is the control - it was already flat, so a run where both
// grow means the measurement is wrong rather than the fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-vecheader-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const SRC = (elem) => `struct P { a: int64, b: int64 }
fn churn(n: int64) -> int64 {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    let v: Vec<${elem}> = Vec::new();
    acc = acc + (v.len() as int64);
    i += 1;
  }
  return acc;
}
fn main() { print("acc " + to_string(churn(200000))); }`;

const peakRssKb = (bin) => new Promise((resolve, reject) => {
  const p = spawn(bin, [], { stdio: 'ignore' });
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

const build = (elem, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, SRC(elem));
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return join(out, 'program');
};

test('llvm: a Vec of structs that is never pushed does not leak its header', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const control = build('int64', 'scalar');
  const struct = build('P', 'struct');
  const runControl = await peakRssKb(control);
  const runStruct = await peakRssKb(struct);
  assert.equal(runControl.code, 0);
  assert.equal(runStruct.code, 0);
  // 200,000 headers at 24 bytes is 4.8 MB. The bound is well under that and well over the noise
  // of a process that allocates and frees the same block in a loop.
  assert.ok(runStruct.peak - runControl.peak < 1024, `200,000 dropped Vec<P> headers retained ${runStruct.peak - runControl.peak} kB over the Vec<int64> control`);
});

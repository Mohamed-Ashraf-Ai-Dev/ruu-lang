// A struct with an array field, passed by value, must free the field blocks its copy owns.
//
// The generated clone allocates a fresh block for every array field (clone_struct::Shape calls
// clone_[float64;8] at each array offset), so a by-value copy owns those blocks. Freeing only the
// outer struct block orphans them: 64 bytes an array field, per copy, forever. The callee that
// drops its by-value parameter is where those copies die, and until this change it pushed
// `structFields: []` and freed the block alone.
//
// Both shapes are checked because they reach the callee differently: a binding used again after
// the call is deep-copied at the call site, and a binding whose last use is the call is moved into
// the parameter with no clone. Both must free exactly once - a second free here is a double free,
// not a leak, so the runs carry MALLOC_CHECK_=3 and MALLOC_PERTURB_=165 to make it abort loudly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-dropstructfields-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const HARD = { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' };

// The binding is read AFTER the call, so the call site must copy it.
const COPIED = `struct S { a: int64, pts: [float64; 8] }
fn sink(s: S) -> int64 { return s.a + (s.pts[0] as int64) + (s.pts[7] as int64); }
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
    acc = acc + sink(s);
    acc = acc + s.a;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

// The binding's last use is the call, so the block is moved into the parameter instead.
const MOVED = `struct S { a: int64, pts: [float64; 8] }
fn sink(s: S) -> int64 { return s.a + (s.pts[0] as int64) + (s.pts[7] as int64); }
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
    acc = acc + sink(s);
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

const build = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  return { b, bin: join(out, 'program') };
};

for (const [name, src, expect] of [
  ['copied', COPIED, 'acc 640000'],
  ['moved', MOVED, 'acc 500000'],
]) {
  test(`llvm: a by-value struct parameter frees the array field its copy owns (${name})`, async (t) => {
    const a = getBackend('llvm').available();
    if (!a.ok) { t.skip(a.reason); return; }
    const { b, bin } = build(name, src);
    assert.equal(b.status, 0, b.stderr);

    const run = spawnSync(bin, ['40000'], { encoding: 'utf8', env: HARD });
    assert.equal(run.status, 0, `the run must not abort: ${run.stderr}`);
    assert.equal(run.stdout.trim(), expect);

    const base = await peakRssKb(bin, '0');
    const many = await peakRssKb(bin, '400000');
    assert.equal(many.code, 0, 'the 400,000-iteration run finished without a double free');
    // 400,000 copies at 64 bytes an array field is 25.6 MB; the bound is a quarter of that.
    assert.ok(many.peak - base.peak < 4096, `400,000 by-value copies retained ${many.peak - base.peak} kB over the 0-iteration run`);
  });
}

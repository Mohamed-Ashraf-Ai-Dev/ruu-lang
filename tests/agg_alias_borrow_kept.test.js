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
// is then freed each iteration, the run stops growing, and the growth assertion goes red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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

const peakRssKb = (bin, arg) => new Promise((resolve, reject) => {
  const p = spawn(bin, [arg], { stdio: 'ignore' });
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

  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished without a use-after-free');
  // 400,000 retained bindings at 32 bytes is 12.8 MB, so growth is the EXPECTED answer here. The
  // refusal is the safe direction: the binding keeps its block because the callee can still reach
  // it after the block ends. Freeing it would be the bug this test exists to catch.
  assert.ok(many.peak - base.peak > 4096, `the copy was freed under a callee that keeps the borrow: only ${many.peak - base.peak} kB retained over 400,000 bindings`);
});

// A struct bound out of a collection is a private copy (`let p = v[i]` deep-copies the element,
// because the Vec stays alive). The copy belongs to the binding, and the binding must free it at
// the end of its block even when the binding is BORROWED in between: `keep_nothing(&p)` hands the
// pointer out for the call's duration only, because the callee provably keeps nothing.
//
// This is the control for that rule. Before it, markFreeLets called onlyFieldReadsOrDroppedArg
// with no borrow-cleared predicate, so every `&local` argument read as an escape and the binding
// kept its block forever; and even when the analysis did clear the borrow, the free record
// reached flushFrees without borrowCleared and was dropped there against the same borrowedLocals
// set. Either half missing leaks, so the check is retention: a program that binds one element per
// iteration must not grow with the iteration count.
//
// Peak RSS is read from /proc while the program runs, the same instrument the sibling
// agg_alias_binding_free.test.js uses. A wrong free shows up here as a crash, so the same program
// is also run at 40,000 iterations and its result checked against the arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-aggaliasborrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// Four int64/float64 fields: 32 bytes, exactly what the leak retains per binding.
const SRC = `struct P { a: int64, b: float64, c: int64, d: int64 }
fn keep_nothing(p: &P) -> int64 { return p.a + p.c + p.d; }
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
    acc = acc + keep_nothing(&p);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;
const file = join(dir, 'agg_alias_borrow.ruu');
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

test('llvm: a borrowed struct bound out of a collection is still freed at the block end', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');

  // The values must not move: 3 * sum(i % 8) for i < 40000.
  const run = spawnSync(bin, ['40000'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), 'acc 420000');

  const base = await peakRssKb(bin, '0');
  const many = await peakRssKb(bin, '400000');
  assert.equal(many.code, 0, 'the 400,000-iteration run finished');
  // 400,000 bindings at 32 bytes is 12.8 MB; the bound is a quarter of that, well clear of the
  // allocator's own growth on a run that should allocate nothing per iteration.
  assert.ok(many.peak - base.peak < 4096, `400,000 borrowed bindings retained ${many.peak - base.peak} kB over the 0-iteration run`);
});

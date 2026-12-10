// A struct bound out of a collection is a private copy (`let p = v[i]` deep-copies the element,
// because the Vec stays alive). The copy belongs to the binding, and the binding must free it at
// the end of its block even when the binding is BORROWED in between: `keep_nothing(&p)` hands the
// pointer out for the call's duration only, because the callee provably keeps nothing.
//
// This is the control for that rule. Before it, markFreeLets called onlyFieldReadsOrDroppedArg
// with no borrow-cleared predicate, so every `&local` argument read as an escape and the binding
// kept its block forever; and even when the analysis did clear the borrow, the free record
// reached flushFrees without borrowCleared and was dropped there against the same borrowedLocals
// set. Either half missing leaks, so the check is the allocation count: a program that binds one
// element per iteration must leave nothing outstanding per iteration.
//
// The count is tools/leak/mtrack_live.c, the same instrument the sibling
// agg_alias_binding_free.test.js uses, at 400,000 and at 800,000 bindings. This test used to read
// peak RSS from /proc and assert a 4096 kB bound, which cannot see a one-block-per-call leak.
// A wrong free shows up here as a crash, so the same program is also run at 40,000 iterations and
// its result checked against the arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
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

  const so = shim();
  // Both counts carry six-digit arguments, so the argument strings the program parses are the same
  // size in both runs and the byte totals are comparable as well as the block counts.
  const few = live(bin, '400000', so);
  const many = live(bin, '800000', so);
  assert.equal(few.out, 'acc 4200000\n', 'the 400,000-binding loop must actually run');
  assert.equal(many.out, 'acc 8400000\n', 'the 800,000-binding loop must actually run');
  console.log(`blocks: ${few.blocks} at 400000, ${many.blocks} at 800000 (${((many.blocks - few.blocks) / 400000).toFixed(3)} per iteration); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `800,000 borrowed bindings left ${many.blocks} blocks outstanding at exit, 400,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `800,000 borrowed bindings left ${many.bytes} B outstanding at exit, 400,000 left ${few.bytes} B`);
});

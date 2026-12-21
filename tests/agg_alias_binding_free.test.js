// A struct bound out of a collection is a private copy: `let p = v[i]` deep-copies the element,
// because the Vec it came from stays alive and the checker does not call that a move. That copy
// belongs to the binding, so it is released at the end of the binding's block - the same rule the
// Vec-of-scalars case has had since S0 (isScalarVecAliasRead), for the same reason.
//
// The check is the allocation count, not retention. It used to assert that peak RSS did not grow
// over 400,000 bindings, with a 4096 kB bound; a peak is a high-water mark, so it cannot see a
// one-block-per-call leak at all (100,000 leaked blocks moved it 96 kB), and it reads megabytes of
// allocator slack for a tree that leaks nothing. The counter is tools/leak/mtrack_live.c, the same
// instrument vec_header_free.test.js and owned_returns_rule.test.js use: blocks and bytes
// outstanding at exit, at 400,000 and at 800,000 bindings, which must be identical.
//
// A wrong free would show up here as a crash rather than as a number, so the same program is also
// run at 40,000 iterations and its result checked against the arithmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-aggalias-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// Four int64/float64 fields: 32 bytes, exactly what the leak retained per binding.
const SRC = `struct P { a: int64, b: float64, c: int64, d: int64 }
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
    acc = acc + p.a + p.c + p.d;
    i += 1;
  }
  print("acc " + to_string(acc));
}`;
const file = join(dir, 'agg_alias.ruu');
writeFileSync(file, SRC);

// Blocks outstanding at exit, from tools/leak/mtrack_live.c. A count is the thing this gate's name
// claims; a peak is not.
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

test('llvm: a struct bound out of a collection does not grow with the iteration count', async (t) => {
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
  // A program that never ran its loop would read the same count on both sides and pass the equality
  // below while measuring nothing, so the work is asserted first.
  assert.equal(few.out, 'acc 4200000\n', 'the 400,000-binding loop must actually run');
  assert.equal(many.out, 'acc 8400000\n', 'the 800,000-binding loop must actually run');
  console.log(`blocks: ${few.blocks} at 400000, ${many.blocks} at 800000 (${((many.blocks - few.blocks) / 400000).toFixed(3)} per iteration); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `800,000 bindings left ${many.blocks} blocks outstanding at exit, 400,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `800,000 bindings left ${many.bytes} B outstanding at exit, 400,000 left ${few.bytes} B`);
});

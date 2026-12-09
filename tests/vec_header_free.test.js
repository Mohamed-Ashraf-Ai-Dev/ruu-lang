// A Vec that is constructed and dropped must not leak its own block, whatever element type it
// was declared with. The 24-byte header is one allocation with no elements in it, so nothing
// about what the Vec might have held can change whether its block may be freed - but the gate
// in FnGen.markFreeLets asked `vecOfScalar(element)` first, so a Vec of structs that was never
// even pushed leaked 24 bytes every time it fell out of scope.
//
// The check is the allocation count, not retention. It used to assert peak RSS did not grow over
// 200,000 drops, with a 1024 kB bound; that is a high-water mark, and it read 1976 kB on the CI
// runner and under the bound here for a tree whose outstanding memory is one 4,096 B block at exit.
// A Vec<int64> is still the control - it was already flat, so a count that differs between the two
// means the measurement is wrong rather than the fix.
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
    acc = acc + (v.len() as int64) + 1;
    i += 1;
  }
  return acc;
}
fn main() { print("acc " + to_string(churn(200000))); }`;

// Blocks outstanding at exit, from tools/leak/mtrack_live.c. A count is the thing the test's name
// claims; a peak is not.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const liveBlocks = (bin, so) => {
  const r = spawnSync(bin, [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

const buildFile = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, readFileSync(src, 'utf8'));
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return join(out, 'program');
};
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
  const so = shim();
  const c = liveBlocks(control, so), s2 = liveBlocks(struct, so);
  // 200,000 headers at 24 bytes is 4.8 MB. One block outstanding is the runtime's own baseline,
  // which both programs hold; anything above it is a header that was never freed.
  // A program that never ran its loop reads 1 block on both sides and would pass the equality
  // below while measuring nothing, so the work is asserted first: 200,000 drops of a 0-length Vec.
  assert.equal(c.out, 'acc 200000\n', 'the control loop must actually run');
  assert.equal(s2.out, 'acc 200000\n', 'the header loop must actually run');
  assert.equal(s2.blocks, c.blocks, `200,000 dropped Vec<P> headers left ${s2.blocks} blocks outstanding, the Vec<int64> control ${c.blocks}`);
  assert.equal(s2.bytes, c.bytes, `200,000 dropped Vec<P> headers left ${s2.bytes} B outstanding, the Vec<int64> control ${c.bytes} B`);
  // The control that matters: this must catch a program that leaks one block per iteration.
  const leakSrc = join(process.cwd(), 'tests/leak-struct-fields/keep_return.ruu');
  const l = liveBlocks(buildFile(leakSrc, 'leaker'), so);
  assert.ok(l.blocks > 1000, `the counter must catch a program that leaks one block per iteration; it read ${l.blocks} blocks`);
});

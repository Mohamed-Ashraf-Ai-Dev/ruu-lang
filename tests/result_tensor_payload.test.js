// A tensor built by a callee and handed back inside a Result: what the wrapper costs per call.
//
// THIS ROW IS A RECONSTRUCTION. The original reading - 7.00 blocks / 262,224 B per call before the
// box fix and 6.00 / 262,208 after - came from a probe that lived in a worktree and was never a
// file, so it cannot be re-run and the exact numbers cannot be reproduced. What is pinned here is
// what the shape reads today, on a tree that carries the Result fixes, so that the next person can
// run it instead of trusting a memory. The unwrapped control is in the same file because the row
// only means something against it: the wrapper is the difference.
//
// The shape: a callee fills a Vec of 32,768 float64 (262,144 B of buffer), wraps the struct in
// core::ok, and the caller unwraps it with `?` and reads one element.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-tensor-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(src, iterations, so) {
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000 {', `i < ${iterations} {`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `run failed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(src, so) {
  const a = run(src, 2000, so), b = run(src, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: a.out };
}

const body = (ret) => `struct Tensor { data: Vec<float64>, }
fn build(n: int64) -> ${ret} {
  var v: Vec<float64> = Vec::new();
  var i: int64 = 0;
  while i < n { v.push(1.5); i += 1; }
  return ${ret === 'Tensor' ? 'Tensor { data: v }' : 'core::ok(Tensor { data: v })'};
}
fn main() -> Result<()> {
  var acc: float64 = 0.0;
  var i: int64 = 0;
  while i < 2000 {
    let t = build(32768)${ret === 'Tensor' ? '' : '?'};
    acc = acc + t.data[0];
    i += 1;
  }
  print("acc " + to_string(acc as int64));
  return core::ok(());
}
`;

test('a tensor returned inside a Result costs the wrapper, and the unwrapped one costs nothing', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this file is the only row for the Result-wrapped payload');
  assert.ok(have('cc'), 'a C compiler is missing: the counter is built from tools/leak/mtrack_live.c');
  const so = shim();
  // The control: the same tensor with no Result. Flat, which is what makes the wrapped number the
  // wrapper's and not the Vec's.
  const plain = perIteration(body('Tensor'), so);
  assert.equal(plain.out, 'acc 3000', `unwrapped: printed ${JSON.stringify(plain.out)}`);
  assert.equal(plain.blocks.toFixed(2), '0.00', `unwrapped: blocks per iteration ${plain.blocks} want 0.00`);
  assert.equal(plain.bytes.toFixed(2), '0.00', `unwrapped: bytes per iteration ${plain.bytes} want 0.00`);
  // The row: 4 blocks and one whole 262,144 B buffer per call. When the payload is released this
  // number moves to the control's, and that is the only thing that should move it.
  const wrapped = perIteration(body('Result<Tensor>'), so);
  assert.equal(wrapped.out, 'acc 3000', `wrapped: printed ${JSON.stringify(wrapped.out)}`);
  assert.equal(wrapped.blocks.toFixed(2), '4.00', `wrapped: blocks per iteration ${wrapped.blocks} want 4.00`);
  assert.equal(wrapped.bytes.toFixed(2), '262184.00', `wrapped: bytes per iteration ${wrapped.bytes} want 262184.00`);
});

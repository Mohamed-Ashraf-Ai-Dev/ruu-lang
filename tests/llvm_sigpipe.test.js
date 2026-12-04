import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const opts = { skip: !llvmInternals.findZig() && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-sigpipe-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
// A reader that closes the pipe early (like `| head -c 100`) is the EPIPE case: the program stops
// at once with exit 141 (128 + SIGPIPE), quietly, on every backend, and never dies by the signal.
const SRC = 'fn main() { var i: int64 = 0; while i < 200000 { print("line {i} xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"); i = i + 1; } }\n';
function closedEarly(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_NO_WARNINGS: '1' } });
    let got = 0, err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.stdout.on('data', (d) => { got += d.length; if (got >= 100) p.stdout.destroy(); });
    p.on('exit', (code, signal) => resolve({ code, signal, got, err }));
  });
}
test('llvm: a reader closing the pipe early ends the program with exit 141, not a signal', opts, async () => {
  const src = join(dir, 'p.ruu'), out = join(dir, 'out');
  writeFileSync(src, SRC);
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const llvm = await closedEarly(join(out, 'program'), []);
  assert.equal(llvm.signal, null);
  assert.equal(llvm.code, 141, llvm.err);
  assert.equal(llvm.err, '');
  const interp = await closedEarly(process.execPath, ['bin/ruu.js', 'run', src]);
  assert.equal(interp.code, llvm.code);
});
test('llvm: output piped to a reader that reads everything is unchanged', opts, () => {
  const src = join(dir, 'q.ruu'), out = join(dir, 'outq');
  writeFileSync(src, 'fn main() { print("a"); print("b"); }\n');
  const b = spawnSync(process.execPath, ['bin/ruu.js', 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'a\nb\n');
});

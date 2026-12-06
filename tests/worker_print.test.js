// A worker's output has to reach stdout. print went through console.log, and a worker thread has
// no stdout stream of its own: its line is queued on the parent's stream and dies when the process
// exits, which is what a synchronous join followed by exit does - so the worker printed nothing and
// the llvm backend, which writes the fd, printed the same line. Output goes to the fd now, in the
// order the program produced it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-wprint-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

test('js: a line printed inside a worker reaches stdout, in order', () => {
  const a = getBackend('js').available();
  if (!a.ok) return;
  const file = join(dir, 'p.ruu');
  writeFileSync(file, 'fn work(n: int64) -> int64 { print("worker " + to_string(n)); return n; } fn main() { print("main"); let h = concurrent::spawn_int64(work, 7); print(to_string(concurrent::join_int64(h))); }');
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'main\nworker 7\n7\n');
});

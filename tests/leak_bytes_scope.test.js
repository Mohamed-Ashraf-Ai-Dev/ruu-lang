// A bytes local from an allocating native is freed at scope end - and NOT freed when something outside
// still holds the block.
//
// The free is only safe under the reads-only proof markFreeLets already runs for strings: every other
// mention of the binding in the block must be a read that keeps no pointer. This test pins both halves,
// because the second one is the direction that would be worse than the leak:
//
//   free   (control)  the block is read through binary::len, which returns a value  -> 0 blocks a call
//   field             it escapes into a struct field                                -> 1 block a call
//   push              it escapes into a Vec that outlives the block                  -> 1 block a call
//   return            it escapes to the caller through a return                      -> 1 block a call
//
// MEASURED UNDER THE MUTATION that bypasses the proof (free the block whatever the reads are):
// every escape case drops from 1 block a call to 0, the program still exits 0, and the counter reports
// NO double free - the block is freed while a struct field, a Vec element and a caller's local still
// point at it. A use-after-free here is silent: nothing but the "must not be freed" assertion below
// catches it, which is why the assertion exists and why it is stated as a count and not as a comment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-bytes-scope-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const b = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (b.status !== 0) throw new Error(`could not build the counter: ${b.stderr}`);

// mode -> blocks a call that must stay live at exit: 0 means the free happened, 1 means it was withheld.
const CASES = [
  ['free', 0],
  ['field', 1],
  ['push', 1],
  ['return', 1],
];

test('a bytes local is freed at scope end unless the block escapes', { skip: !ZIG && 'Zig unavailable' }, () => {
  const out = join(dir, 'probe');
  const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/bytesescape.ruu'),
    '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the fixture did not build: ${(build.stdout + build.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  const bin = join(out, 'program');
  for (const [mode, want] of CASES) {
    const at = (n) => {
      const r = spawnSync(bin, [mode, String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
      assert.ok(m, `${mode} at n=${n}: no total (exit ${r.status})`);
      assert.equal(r.status, 0, `${mode} at n=${n}: the fixture failed`);
      return Number(m[1]);
    };
    const a200 = at(200), a400 = at(400);
    const perCall = (a400 - a200) / 200;
    assert.equal(perCall, want,
      want === 0
        ? `${mode}: the block must be FREED at scope end; ${perCall} block(s) a call stayed live`
        : `${mode}: the block must NOT be freed - it escapes; ${perCall} block(s) a call stayed live, expected ${want}`);
  }
});

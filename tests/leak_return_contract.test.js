// A returned string is never freed at the caller, and an explicit `return` does not change that.
//
// This pins the two properties that get re-derived wrongly, both measured on
// examples/leak/returnprobe.ruu at n=200 against n=400:
//
//   1. BOUND AND UNBOUND ARE THE SAME, block for block: `let a = fresh(i)` and `char_len(fresh(i))`
//      leak the same number of blocks, so the caller's binding is not the variable. (The byte totals
//      differ by a constant 2 B - one allocation that only the bound form makes - which is why the
//      assertion here is on the slope, per call, and not on the totals.)
//   2. A CONCAT CALLEE LEAKS ONE BLOCK, NOT TWO: its own temporary IS freed and only its result is not.
//      Two blocks a call is what a leak of both would look like, and running the plain callee beside the
//      concat one is the only way to see the difference.
//
// The block that leaks is the returned string, whatever the caller does with it, so the leak belongs to
// the callee's frame: a --mode=debug site run puts the single site in to_string's frame for fresh and in
// concat's for concat, one site, every call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-returnprobe-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const so = join(dir, 'mtrack.so');
const build = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
if (build.status !== 0) throw new Error(`could not build the counter: ${build.stderr}`);

const MODES = ['fresh-bound', 'fresh-unbound', 'concat-bound', 'concat-unbound'];

function program() {
  const out = join(dir, 'probe');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/returnprobe.ruu'),
    '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `the fixture did not build: ${(b.stdout + b.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  return join(out, 'program');
}

function measure(bin, mode, n) {
  const r = spawnSync(bin, [mode, String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
  assert.ok(m, `${mode} at n=${n}: the counter printed no total (exit ${r.status})`);
  assert.equal(r.status, 0, `${mode} at n=${n}: the fixture failed`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

const table = new Map();
test('the four returned-string cases, and what each one leaks per call', { skip: !ZIG && 'Zig unavailable' }, () => {
  const bin = program();
  for (const mode of MODES) {
    const a = measure(bin, mode, 200), b = measure(bin, mode, 400);
    const perCall = (b.blocks - a.blocks) / 200;
    table.set(mode, { a, b, perCall, bytesPerCall: (b.bytes - a.bytes) / 200 });
    assert.equal(perCall, 1, `${mode}: a returned string leaks 1 block a call; measured ${perCall}`);
  }
  // 1. binding is not the variable: block for block, at both sizes.
  for (const [bound, unbound] of [['fresh-bound', 'fresh-unbound'], ['concat-bound', 'concat-unbound']]) {
    assert.equal(table.get(bound).a.blocks, table.get(unbound).a.blocks, `${bound} and ${unbound} at n=200`);
    assert.equal(table.get(bound).b.blocks, table.get(unbound).b.blocks, `${bound} and ${unbound} at n=400`);
  }
  // 2. the concat callee leaks one block, not two: two would be a leak of the temporary as well.
  assert.equal(table.get('concat-bound').perCall, 1, 'the concat temporary is freed; only the result leaks');
  assert.ok(table.get('concat-bound').bytesPerCall > table.get('fresh-bound').bytesPerCall,
    'the concat result carries its extra bytes, so the leaked block is the result and not the temporary');
});

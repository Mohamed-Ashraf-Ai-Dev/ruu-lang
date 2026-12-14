// The same binding passed twice to a callee that owns its parameters.
//
// The second read of the binding is its last use, so the ownership pass marked it `$owned` and the
// call site handed over the binding's own block; the callee freed both parameters and the binding
// freed its block at the end of the same iteration. One block with two owners, and glibc aborted
// with "free(): double free detected in tcache 2" before the program printed anything.
//
// WHAT A WRONG ANSWER LOOKS LIKE, so the assertions are worth more than the exit code: if the first
// argument stopped being copied, the callee frees the block the binding still owns and the abort
// returns; if the callee stopped freeing an argument, the abort disappears and the retained count
// rises by one block a call. The Vec element is read back after the loop for the same reason - a
// fix that made both arguments one block would print a wrong id or crash here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-ownarg-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a binding passed twice is copied for both arguments, and the Vec element survives', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for the twice-passed binding');
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'tests/own-arg-free/bound_twice_alias.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `the program aborted (a double free): ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trim(), '4000 3', `the answer and the element read back after the loop: ${r.stdout}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  assert.ok(Number(m[1]) < 50, `nothing is stranded: ${m[1]} blocks`);
});

// fieldVecStorePlan finds the struct local through an enclosing block. The shape is the commonest
// one there is - `var w = W { ... }` before a loop, the field store inside the loop - and it used to
// get no free at all, 22.00 blocks / 600.00 B per iteration on the parent commit.
//
// The declaration is taken only when the name is bound exactly once in the function, the escape walk
// then covers the whole body, and a `let` that aliases w.<field> before the store refuses: that last
// check is what keeps the control from becoming a double free, and it is measured both ways - the
// harness asserts the exit status before it reads the counter, and the commit records the DFREE run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { skipWithoutZig } from './helpers/toolchain.js';
const NO_ZIG = skipWithoutZig();

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-outer-store');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-outer-store-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function build(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} exited ${r.status}: the block freed was still owned: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000, out: b.out };
}

test('a store through an enclosing-block local frees the old list, and an alias still vetoes', { timeout: 900000, skip: NO_ZIG }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the outer-block store free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const outer = perIteration('outer_store', so);
  assert.equal(outer.blocks.toFixed(2), '0.00', `outer_store: blocks per iteration ${outer.blocks} want 0.00 (22.00 before the fix)`);
  assert.equal(outer.bytes.toFixed(2), '0.00', `outer_store: bytes per iteration ${outer.bytes} want 0.00 (600.00 before the fix)`);
  // Four pairs per iteration, each adding q.mu + 0.5 = 1.0, so 4.0 per iteration and 16000.0 at 4,000.
  assert.equal(outer.out, '16000.0', `outer_store: the loop did not run: printed ${outer.out}, want 16000.0`);
  const alias = perIteration('alias_control', so);
  assert.equal(alias.blocks.toFixed(2), '2.00', `alias_control: blocks per iteration ${alias.blocks} want 2.00 - the veto moved`);
  assert.equal(alias.bytes.toFixed(2), '88.00', `alias_control: bytes per iteration ${alias.bytes} want 88.00 - the veto moved`);
  // keep.len() is 0 and acc adds 4 per iteration, so 16000 at 4,000.
  assert.equal(alias.out, '16000', `alias_control: the loop did not run: printed ${alias.out}, want 16000`);
});

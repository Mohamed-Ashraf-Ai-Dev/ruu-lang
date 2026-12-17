// A store into an ARRAY element of a struct copy (`p.kn[k] = ...`) is not a transfer of the block.
// onlyFieldReadsOrDroppedArg treated it as "assign-to-local" and vetoed the copy's free, so a loop
// body that bound two element copies out of a Vec and mutated one of them leaked both, 20.00 blocks
// / 640.00 B per iteration on the commit before this fix. The element type decides: a scalar (or
// enum) element cannot orphan anything the block owns, so the free stands; an element that owns
// memory keeps the veto, and that control must not move at all - freeing there would be a
// use-after-free, which reads as a smaller number and is worse than the leak.
//
// The harness runs every fixture under tools/leak/mtrack_live.so and asserts the exit status: a
// non-zero exit is the double-free signal, so a fix that frees a live block fails here even if its
// count looks better. The work guard is each fixture's own printed answer at 4,000 iterations.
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
const fixtures = join(root, 'tests/leak-elemcopy');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-elemcopy-')); dirs.push(d); return d; };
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

test('a scalar element store keeps the copy free, and an owning element keeps the veto', { timeout: 900000, skip: NO_ZIG }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the element-store free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  // Both copies in the loop body are freed now, so the fixture is flat.
  const flat = perIteration('elem_field_assign', so);
  assert.equal(flat.blocks.toFixed(2), '0.00', `elem_field_assign: blocks per iteration ${flat.blocks} want 0.00 (20.00 before the fix)`);
  assert.equal(flat.bytes.toFixed(2), '0.00', `elem_field_assign: bytes per iteration ${flat.bytes} want 0.00 (640.00 before the fix)`);
  // Four pairs per iteration, each adding q.mu + 0.5 = 0.5, so 2.0 per iteration and 8000.0 at 4,000.
  assert.equal(flat.out, '8000.0', `elem_field_assign: the loop did not run: printed ${flat.out}, want 8000.0`);
  // The veto control must be exactly where it was: the same leak, no crash, its own answer.
  const veto = perIteration('owning_elem_veto', so);
  assert.equal(veto.blocks.toFixed(2), '54.00', `owning_elem_veto: blocks per iteration ${veto.blocks} want 54.00 - the veto moved`);
  assert.equal(veto.bytes.toFixed(2), '1336.00', `owning_elem_veto: bytes per iteration ${veto.bytes} want 1336.00 - the veto moved`);
  // Four holders per iteration, each adding k = 1, so 4 per iteration and 16000 at 4,000.
  assert.equal(veto.out, '16000', `owning_elem_veto: the loop did not run: printed ${veto.out}, want 16000`);
});

// A store of a fresh Vec into a Vec FIELD of a struct frees the list it replaced. Two shapes:
//
// mut_param  - `w.pairs = np` where `w: &mut W`. The old list, its elements and their buffer were
//              never freed, 2.00 blocks / 88.00 B per iteration, because the store rule only knew a
//              struct literal bound in the same block.
// same_block - `b.v = a1; b.v = a2` on a literal bound in the same block. The first store's list
//              leaked, 6.00 blocks / 208.00 B per iteration; the second one was already freed. With
//              the fix the first store frees too, so the fixture reads 3.00 / 96.00 - the remaining
//              charge is the list the LAST store leaves in the struct at the end of the iteration,
//              which is the local's own free and not this rule's.
//
// The harness asserts the exit status before it reads the counter, so a free of a still-owned block
// fails here as a crash rather than passing as a smaller number. The negative control this file was
// committed with is the same two fixtures at the parent commit: 2.00 / 88.00 and 6.00 / 208.00.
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
const fixtures = join(root, 'tests/leak-field-store');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-field-store-')); dirs.push(d); return d; };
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

test('a store into a Vec field frees the list it replaced, in both shapes', { timeout: 900000, skip: NO_ZIG }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the field-store free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const want = { mut_param: [0, 0], same_block: [3, 96] };
  for (const [name, [wb, wby]] of Object.entries(want)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), wb.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${wb}`);
    assert.equal(got.bytes.toFixed(2), wby.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${wby}`);
    // Both fixtures build four elements and print their length: a folded loop would print nothing.
    assert.equal(got.out, '4', `${name}: the loop did not run: printed ${got.out}, want 4`);
  }
});

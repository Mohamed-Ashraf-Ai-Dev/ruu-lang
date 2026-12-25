import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A STORE OF A FIELD READ IS A KEEP, AND A SCALAR FIELD IS NOT.
//
// The walk cleared every field and index read rooted at the parameter without asking the field's
// type or where the read went. Reading `b.s` moves no block, so clearing the read is right; what was
// wrong is that the STORE was invisible - `g = b.s` writes the parameter's block pointer into a
// global and the walk saw only the read, so the caller freed a block the callee had stored. Measured
// on 77505b92, llvm backend: the storing body exits 3 and the same body binding the borrow first
// (`let c = b; g = c.s;`) exits 0, on the same pointer.
//
// THE FIX ASKS THE FIELD'S TYPE, and the third case is what stops it over-refusing: a callee that
// only READS a string field through a borrow must stay flat, because refusing every heap field read
// would turn this use-after-free into two leaked blocks a call. That version was measured and
// rejected: 4001 -> 8001 blocks on the read-only fixture.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/retain_field_store');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-rfs-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const exitOf = (name) => spawnSync(join(build(name), 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } }).status;

test('a callee that stores a string field of a borrowed struct keeps the block', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.equal(exitOf('field_store'), 0, 'the program read a block the callee stored: the caller freed it');
});

test('the control: the same body binding the borrow first reads the value intact', () => {
  assert.ok(zigOk, 'zig is missing: the control must not be skipped silently');
  assert.equal(exitOf('field_store_bound'), 0, 'the bound control failed, so the fixture is at fault and not the walk');
});

test('a callee that only READS a string field still keeps nothing: flat at both sizes', () => {
  assert.ok(zigOk, 'zig is missing: the over-refusal control must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = join(dir(), 'mtrack_live.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, `the allocation counter must build: ${c.stdout}${c.stderr}`);
  const total = (name) => {
    const r = spawnSync(join(build(name), 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    assert.equal(r.status, 0, `${name} ran: ${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `no counter line for ${name}: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]) };
  };
  const a = total('field_read_2000'), b = total('field_read_4000');
  assert.equal(b.blocks - a.blocks, 0, `a read-only field read leaked ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `a read-only field read leaked ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

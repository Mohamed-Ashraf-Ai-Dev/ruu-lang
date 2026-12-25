import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A METHOD CALL ON THE PARAMETER: THE CALLEE IS THE RECEIVER.
//
// The two VEC_METHODS branches in the walk judge a receiver only when the method's name is one this
// file lists, and the walk of a call's arguments never visits the callee expression - so for every
// other method the receiver was never judged and the proof answered "keeps nothing" by default. A
// callee that stores `self.s` therefore left the caller free to release the block.
//
// Measured on 77505b92, llvm backend: `fn takes(b: &B) { b.grab(); }` where `grab` stores `self.s`
// exits 3, AND renaming the method to `fill` still exits 3 - which is the tell that the name was
// never looked at. Both are fixtures here, because a fix that keyed on the name would pass one and
// fail the other.
//
// The third case is the over-refusal control: the first version of this fix asked the proof with the
// bare method name, which leaves the signature unfound and the answer a veto, and turned a method
// that only READS into two leaked blocks a call (1 -> 4001 blocks on method_read_{2000,4000}). The
// receiver has to be asked about as a receiver: fnTypes is keyed Owner::name, and the proof's index
// for a compound name counts arguments, so the receiver is index -1.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/retain_method_receiver');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-rmr-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const exitOf = (name) => spawnSync(join(build(name), 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } }).status;

test('a method that stores a field of the receiver keeps the block', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.equal(exitOf('method_store'), 0, 'the program read a block the callee stored: the caller freed it');
});

test('renaming the method does not change the answer, because the name is not the callee', () => {
  assert.ok(zigOk, 'zig is missing: the renamed fixture must not be skipped silently');
  assert.equal(exitOf('method_store_renamed'), 0, 'the renamed method still fails, so the walk is reading a name');
});

test('a method that only READS a field still keeps nothing: flat at both sizes', () => {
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
  const a = total('method_read_2000'), b = total('method_read_4000');
  assert.equal(b.blocks - a.blocks, 0, `a read-only method leaked ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks})`);
  assert.equal(b.bytes - a.bytes, 0, `a read-only method leaked ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

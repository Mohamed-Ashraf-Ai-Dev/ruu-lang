import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE NAME IS NOT THE CALLEE: a program may define its own `fn print(s: string)` that STORES its
// argument, and the retention walk used to read that call as the builtin that keeps nothing - so the
// caller freed a block the callee had stored, and the program read freed memory. Measured on
// 77505b92, llvm backend: the storing program exits 3, and the same program with the function
// renamed `prnt` exits 0. A use-after-free decided by what a program named its function.
//
// THE WHITELIST IS ABOUT THE BUILTIN, so it applies only when the name does not resolve to a
// declaration in this program. The fix narrows a whitelist, and a narrowing over-refuses if it is
// wrong, so the third case here is the other direction: the real builtin must still keep nothing and
// free its temporary.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/retain_builtin_name');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-rbn-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
// THE SIGNAL IS THE EXIT CODE. The fixture answers 0 only when the value the callee stored is still
// intact at the end, and 3 when it is not, so no output has to be parsed to read the verdict.
const exitOf = (name) => spawnSync(join(build(name), 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } }).status;

test('a user function named print keeps what it stores, so the caller must not free it', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.equal(exitOf('shadow_store'), 0, 'the program read a block the callee stored: the caller freed it');
});

test('the control: the same program with the function renamed reads the value intact', () => {
  assert.ok(zigOk, 'zig is missing: the control must not be skipped silently');
  assert.equal(exitOf('shadow_store_renamed'), 0, 'the renamed control failed, so the fixture is at fault and not the walk');
});

test('the real builtin still keeps nothing: print of a temporary frees it, flat at both sizes', () => {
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
  const a = total('builtin_print_2000'), b = total('builtin_print_4000');
  assert.equal(b.blocks - a.blocks, 0, `print leaked ${b.blocks - a.blocks} blocks over 2000 extra iterations (${a.blocks} -> ${b.blocks}): the whitelist stopped matching the builtin`);
  assert.equal(b.bytes - a.bytes, 0, `print leaked ${b.bytes - a.bytes} B over 2000 extra iterations (${a.bytes} -> ${b.bytes})`);
});

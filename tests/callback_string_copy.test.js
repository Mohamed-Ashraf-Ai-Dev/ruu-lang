import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

// A RU F N CROSSING INTO C AS A CALLBACK: THE THUNK'S COPY IS NEVER RELEASED.
//
// compiler/backend/llvm.js says of the callback thunk: "a string parameter arrives as (pointer, byte
// length) ... and is borrowed: valid for the duration of the call, never freed by Ruu." The IR says
// otherwise: the thunk calls ruu_rt_c_strn to copy the C buffer into a fresh Ruu string and passes
// that pointer to the callback, and nothing frees it. docs/C_ABI.md has described the copy correctly
// since it was written ("the thunk copies it into an owned, NUL-terminated Ruu string before the
// callback runs, so the callback may keep it") - the comment is the one that is wrong.
//
// TWO ASSERTIONS, POINTING OPPOSITE WAYS, and both have to hold at once:
//   read_*  a callback that only reads is FLAT now: the thunk frees its copy after the call, but only
//           when the callback's body provably keeps nothing of the parameter (stringParamNotKept).
//           The numbers it read before the fix are kept below and run against the live fixtures.
//   keep    a callback that ALIASES the string into a global must still print it correctly after the
//           C call returns. This is the half a leak fix breaks: freeing the copy in the thunk would
//           free a block the program kept, which is worse than the leak.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/callback_string_copy');
const zigPath = llvmInternals.findZig();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = !zigPath && 'Zig unavailable';
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-cbs-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const lib = () => {
  const o = join(dir(), 'cblib.o'), a = join(dir(), 'libcblib.a');
  const cc = spawnSync(zigPath, ['cc', '-fno-sanitize=undefined', '-c', join(FIX, 'cblib.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stderr);
  const ar = spawnSync(zigPath, ['ar', 'rcs', a, o], { encoding: 'utf8' });
  assert.equal(ar.status, 0, ar.stderr);
  return a;
};
const build = (name, a) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--link=${a}`, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};
const LEAK_BEFORE_FIX = { blocks: 2000, bytes: 18000 }; // 1.00 block / 9.0 B per crossing

test('a callback that only reads is flat: the thunk releases its copy, and the pre-fix numbers are kept', { skip }, () => {
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim(), a = lib();
  const p = run(build('read_2000', a), so), q = run(build('read_4000', a), so);
  assert.equal(p.out.trim(), 'acc 16000', 'the 2000-crossing answer');
  assert.equal(q.out.trim(), 'acc 32000', 'the 4000-crossing answer');
  assert.equal(q.blocks - p.blocks, 0, `the crossings added ${q.blocks - p.blocks} blocks over 2000 extra crossings (${p.blocks} -> ${q.blocks})`);
  assert.equal(q.bytes - p.bytes, 0, `the crossings added ${q.bytes - p.bytes} B over 2000 extra crossings (${p.bytes} -> ${q.bytes})`);
});

test('a callback that keeps the string still reads it after the C call returns', { skip }, () => {
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const r = run(build('keep', lib()), shim());
  assert.equal(r.out.trim(), 'kept 8 abcdefgh', 'the kept string survives the call: a thunk that freed it would print garbage here');
});

test('the crossing comparator is shown able to fail in both directions', { skip }, () => {
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim(), a = lib();
  const p = run(build('read_2000', a), so), q = run(build('read_4000', a), so);
  const leaked = (x, y, want) => {
    assert.equal(y.blocks - x.blocks, want.blocks, `leaked ${y.blocks - x.blocks} blocks, the declared leak is ${want.blocks}`);
    assert.equal(y.bytes - x.bytes, want.bytes, `leaked ${y.bytes - x.bytes} B, the declared leak is ${want.bytes}`);
  };
  assert.throws(() => leaked(p, p, LEAK_BEFORE_FIX), /leaked 0 blocks/);          // flat: the pre-fix numbers must be rejected
  assert.throws(() => leaked(p, { blocks: p.blocks + 3000, bytes: p.bytes + 27000 }, LEAK_BEFORE_FIX), /leaked 3000 blocks/); // a second leak: above
  void q;
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A CLOSURE THAT TAKES A VEC BY VALUE: NO DROP AT ALL, 2.00 blocks a call, and the claim names its
// own control.
//
// compiler/backend/llvm.js says of a closure's Vec parameter: "takes ownership of it and frees it on
// every exit, exactly like a top-level function's by-value Vec parameter". Measured, the closure
// frees nothing - not the buffer and not the header - while the top-level function with the same body
// called the same way is flat at 2 blocks / 4112 B at both sizes. The sentence says the two behave
// the same; the number says they differ by the whole value.
//
// BOTH ROWS ARE FLAT NOW, and the pre-fix numbers are kept and run against the live fixtures on every
// pass, so a return of the leak fails here rather than in a profile.
//
// THE CAUSE WAS NOT THE CLOSURE. The closure's drop plan was emitted and ran - the IR has its
// ruu_rt_vec_free before the ret - and the two blocks a call that leaked were the CALLER's temporary:
// the call site clones the Vec for the closure's by-value parameter, the closure frees the copy, and
// the block the caller built (a call returning a fresh Vec) was freed by nobody. Four allocations a
// call, two released. The call site now frees that temporary once the call returns, which is what a
// named-function call already did - that is why the control was flat.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/closure_vec_param');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-cvp-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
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
// The two fixtures answer different numbers on purpose: `total(&v)` sums 1+2+3 = 6 a call, `len(v)`
// is 3 a call. Each is asserted, so a fixture that quietly stopped calling the function would fail
// here rather than pass as a flat counter.
const pair = (name, so) => {
  const want = ['acc 6000', 'acc 12000'];
  const a = run(build(`${name}_2000`), so), b = run(build(`${name}_4000`), so);
  assert.equal(a.out.trim(), want[0], `${name}: the 2000-iteration answer`);
  assert.equal(b.out.trim(), want[1], `${name}: the 4000-iteration answer`);
  return { a, b };
};
const flat = (p, name) => {
  assert.equal(p.b.blocks - p.a.blocks, 0, `${name}: added ${p.b.blocks - p.a.blocks} blocks over 2000 extra iterations (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(p.b.bytes - p.a.bytes, 0, `${name}: added ${p.b.bytes - p.a.bytes} B over 2000 extra iterations (${p.a.bytes} -> ${p.b.bytes})`);
};
const LEAK_BEFORE_FIX = { blocks: 4000, bytes: 96000 }; // 2.00 blocks / 48.0 B a call
const leaked = (p, name, want) => {
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, want.blocks, `${name}: leaked ${db} blocks over 2000 extra iterations, the leak this row was built on is ${want.blocks} (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, want.bytes, `${name}: leaked ${dbytes} B over 2000 extra iterations, the leak this row was built on is ${want.bytes} (${p.a.bytes} -> ${p.b.bytes})`);
};

test('the top-level function control is flat: the same body, called the same way', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  flat(pair('fn', shim()), 'fn');
});

test('a closure taking a Vec by value is flat: the caller frees the temporary it built', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  flat(pair('closure', shim()), 'closure');
});

test('the leak comparator is shown able to fail in both directions, on numbers that really occur', () => {
  assert.ok(zigOk, 'zig is missing: the guard for the guard must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const fn = pair('fn', so), closure = pair('closure', so);
  // BELOW: the leak coming back. The live pair reads flat; the pre-fix numbers must be rejected.
  assert.throws(() => leaked(closure, 'closure-as-if-leaking-again', LEAK_BEFORE_FIX), /leaked 0 blocks/);
  assert.throws(() => leaked({ a: closure.a, b: { blocks: closure.a.blocks + 6000, bytes: closure.a.bytes + 144000 } }, 'synthetic-bigger', LEAK_BEFORE_FIX), /leaked 6000 blocks/);
});

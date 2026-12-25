import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A BY-VALUE VEC PARAMETER USED THROUGH A BORROW: 1.00 block / 24.0 B a call, and it is a HALF FREE,
// which is why it is pinned rather than left to a profile.
//
// The Vec drop rule accepts a parameter only when every mention is whitelisted, and its borrow branch
// needs the generator to ask the callee's body; the drop pass runs before dropParams exists, so the
// borrow refused the Vec drop. The STRUCT drop rule then took the parameter - a Vec is a named struct
// type - and that rule frees the OUTER block only, which for a Vec is its header. Header freed, buffer
// leaked.
//
// The control is the same body reading through len(), which the Vec rule accepts: flat at 2 blocks /
// 4112 B at both sizes, with ruu_rt_vec_free in the IR. It is what proves the counter can see both
// blocks being released, so the leaking row is about this shape and not about the counter.
//
// BOTH ROWS ARE FLAT NOW, and the numbers this one used to read are kept in the file and run against
// the live fixtures on every pass, so a return of the half-free fails here in the words of the
// defect. The fix is three parts, and the third is the one the first two could not work without: the
// borrow exemption in the Vec rule (a mention whose parent is a Borrow cannot hand out ownership), the
// struct rule refusing a Vec outright, and the Vec drop entry carrying borrowCleared so the EXIT path
// stops skipping it - a Vec parameter read through a borrow always was borrowed, and without that
// answer the entry was dropped on the way out of any body that returns.
//
// Two earlier attempts
// were measured and rejected before this row was written, and they are recorded here so nobody
// spends an hour repeating them: passing the generator into onlyVecSafe at the drop site read 2
// blocks a call for show(mk()) and 3 for the local form and turned tests/passthru-local red (the
// double-free detector); handing the struct rule's Vec entries to the Vec release read 2 blocks in
// every form and turned passthru-local red as well - it made the free worse, not better.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/vec_param_drop');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vpd-')); dirs.push(d); return d; };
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
  const want = name === 'len' ? ['acc 6000', 'acc 12000'] : ['acc 12000', 'acc 24000'];
  const a = run(build(`${name}_2000`), so), b = run(build(`${name}_4000`), so);
  assert.equal(a.out.trim(), want[0], `${name}: the 2000-iteration answer`);
  assert.equal(b.out.trim(), want[1], `${name}: the 4000-iteration answer`);
  return { a, b };
};
const flat = (p, name) => {
  assert.equal(p.b.blocks - p.a.blocks, 0, `${name}: added ${p.b.blocks - p.a.blocks} blocks over 2000 extra iterations (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(p.b.bytes - p.a.bytes, 0, `${name}: added ${p.b.bytes - p.a.bytes} B over 2000 extra iterations (${p.a.bytes} -> ${p.b.bytes})`);
};
const LEAK_BEFORE_FIX = { blocks: 2000, bytes: 48000 }; // 1.00 block / 24.0 B a call
const leaked = (p, name, want) => {
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, want.blocks, `${name}: leaked ${db} blocks over 2000 extra iterations, the leak this row was built on is ${want.blocks} (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, want.bytes, `${name}: leaked ${dbytes} B over 2000 extra iterations, the leak this row was built on is ${want.bytes} (${p.a.bytes} -> ${p.b.bytes})`);
};

test('the len() control is flat, so the counter can see both blocks released', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  flat(pair('len', shim()), 'len');
});

test('a Vec parameter read through a borrow is flat: the half-free is gone, and its numbers are kept', () => {
  assert.ok(zigOk, 'zig is missing: this row must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  flat(pair('borrow', shim()), 'borrow');
});

test('the leak comparator is shown able to fail in both directions, on numbers that really occur', () => {
  assert.ok(zigOk, 'zig is missing: the guard for the guard must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const len = pair('len', so), borrow = pair('borrow', so);
  // BELOW: the half-free coming back. The live pair reads flat; the pre-fix numbers must be rejected.
  assert.throws(() => leaked(borrow, 'borrow-as-if-leaking-again', LEAK_BEFORE_FIX), /leaked 0 blocks/);
  // ABOVE: a leak larger than the one this row was built on.
  assert.throws(() => leaked({ a: len.a, b: { blocks: len.a.blocks + 3000, bytes: len.a.bytes + 72000 } }, 'synthetic-bigger', LEAK_BEFORE_FIX), /leaked 3000 blocks/);
});

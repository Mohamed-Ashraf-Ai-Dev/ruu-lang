// A STRING BUILT IN A TRAIT-OBJECT CALL'S ARGUMENT POSITION IS NEVER FREED: one block a call.
//
// The free-function call site (llvm.js, the `t.fn` branch) and the concrete method call site (the
// `t.owner` branch) both arm a free for a temporary the callee provably keeps nothing of. A dyn call
// goes through dynCall, which has no temp-free arm at all, so the block the concatenation built is
// nobody's: the callee does not own it, the caller never frees it.
//
// This is a LEAK, not a crash, and it is pinned as a defect rather than fixed: the row holds the
// number at both ends, so a fix turns it red on purpose and the next person updates the number
// instead of never learning it moved. The control is the same body with the call resolved
// statically, which must read flat; the pair is what makes the dyn number a fact about the dyn path
// rather than about the concatenation or the loop.
//
// Measured with tools/leak/mtrack_live.c, which counts libc mallocs (the class a string buffer lives
// in). The dyn pair: 2010 blocks / 15148 B at 2,000 iterations and 4010 / 27148 at 4,000, i.e.
// 2,000 blocks and 12,000 B over the extra 2,000 iterations: one block of six bytes a call, which
// is "a" plus a four-digit number and its NUL. The concrete pair reads 7 blocks / 4226 B at both
// sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/dyn_call_string_temp');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-dynstr-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const shim = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (name) => {
  const out = join(dir(), name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(FIX, `${name}.ruu`), '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build ${name}: ${b.stdout}${b.stderr}`);
  return out;
};
const run = (out, n, so) => {
  const r = spawnSync(join(out, 'program'), [String(n)], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so },
  });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};
const pair = (name, so) => {
  const a = run(build(`${name}_2000`), 2000, so);
  const b = run(build(`${name}_4000`), 4000, so);
  assert.equal(a.out.trim(), 'acc=8890', `${name}: the 2,000-iteration run prints its own answer`);
  assert.equal(b.out.trim(), 'acc=18890', `${name}: the 4,000-iteration run prints its own answer`);
  return { a, b };
};

// The defect, as measured on 25 Dec: one block of six bytes a call. Both ends are held, so a fix
// (which removes the growth) and a regression (which makes it larger) each turn this row red.
const DYN_LEAK = { blocks: 2000, bytes: 12000 };

test('a string temporary in a dyn call argument is never freed: one block a call, pinned', () => {
  assert.ok(zigOk, 'zig is missing: this row is a measurement and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const p = pair('dyn', shim());
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, DYN_LEAK.blocks, `dyn call: leaked ${db} blocks over 2000 extra iterations, pinned at ${DYN_LEAK.blocks} (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, DYN_LEAK.bytes, `dyn call: leaked ${dbytes} B over 2000 extra iterations, pinned at ${DYN_LEAK.bytes} (${p.a.bytes} -> ${p.b.bytes})`);
});

test('the same body resolved statically is flat, so the leak is the dyn path', () => {
  assert.ok(zigOk, 'zig is missing: this row is a measurement and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const p = pair('concrete', shim());
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, 0, `concrete call: added ${db} blocks over 2000 extra iterations (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, 0, `concrete call: added ${dbytes} B over 2000 extra iterations (${p.a.bytes} -> ${p.b.bytes})`);
});

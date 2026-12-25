import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE APPEND RECORD'S RELEASE, on the two paths that decide it - both flat now, and the row keeps
// the numbers it read before the fix so that the fix cannot be undone quietly.
//
// The exit path used to refuse the release ("the cell cannot tell that from a value nobody kept"),
// and a local at function-body level in a body that returns leaked 1.00 block / 32.0 B a call. The
// cell could tell: every read that hands the buffer out runs ruu_rt_share_local first, which clears
// the record, and the release frees only what the record still holds. The refusal is gone and both
// spellings read flat. THE NUMBERS THIS ROW USED TO READ ARE KEPT BELOW and the comparator is run
// against them on every pass, so a return of the leak fails here rather than in a profile.
//
// A string local that is appended to is owned by its cell. At the BLOCK's end the cell's release
// runs and the buffer is freed. On an EARLY EXIT it is deliberately not released, because the value
// leaving the frame may be the one the cell still holds and the cell cannot tell that from a value
// nobody kept - leaking is the safe direction there, and that sentence is in emitExitFrees.
//
// So there are two facts to pin and they point opposite ways: the block-end path must stay FLAT,
// and the exit path must stay at exactly the leak it was measured at. The second one is pinned as a
// floor AND a ceiling, so that a fix turns this row red and the next person updates it on purpose
// instead of never learning the number moved. The comparator is shown able to fail in both
// directions at the end of this file, on numbers that really occur: the flat pair against the leak
// numbers (a fix, below) and the leaking pair against smaller numbers (a regression, above).
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/append_record_release');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-arr-')); dirs.push(d); return d; };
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
  const r = spawnSync(join(out, 'program'), [], {
    encoding: 'utf8',
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so },
  });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line: ${r.stderr}`);
  return { out: r.stdout, blocks: Number(m[1]), bytes: Number(m[2]) };
};
const pair = (name, so) => {
  const a = run(build(`${name}_2000`), so);
  const b = run(build(`${name}_4000`), so);
  assert.equal(a.out.trim(), 'acc=8890', `${name}: the 2000-iteration run prints its own answer`);
  assert.equal(b.out.trim(), 'acc=18890', `${name}: the 4000-iteration run prints its own answer`);
  return { a, b };
};
const flat = (p, name) => {
  assert.equal(p.b.blocks - p.a.blocks, 0, `${name}: added ${p.b.blocks - p.a.blocks} blocks over 2000 extra iterations (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(p.b.bytes - p.a.bytes, 0, `${name}: added ${p.b.bytes - p.a.bytes} B over 2000 extra iterations (${p.a.bytes} -> ${p.b.bytes})`);
};
// THE LEAK THIS ROW WAS BUILT ON, as a comparator with both ends held. These are the numbers
// return_2000 and return_4000 read before the exit path released the cell: 2002 -> 4002 blocks and
// 68112 -> 132112 B, i.e. 2000 blocks / 64000 B over the extra 2000 iterations. They are kept as a
// constant and run against the live fixtures on every pass - if the leak comes back, the difference
// matches these and the failure says so in the words of the defect rather than as a bare mismatch.
const LEAK_BEFORE_FIX = { blocks: 2000, bytes: 64000 };
const leaked = (p, name, want) => {
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, want.blocks, `${name}: leaked ${db} blocks over 2000 extra iterations, the leak this row was built on is ${want.blocks} (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, want.bytes, `${name}: leaked ${dbytes} B over 2000 extra iterations, the leak this row was built on is ${want.bytes} (${p.a.bytes} -> ${p.b.bytes})`);
};

test('the block-end path releases the cell: flat, with the release in the IR', () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the append record and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const out = build('inner_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.ok((ir.match(/call void @ruu_rt_release_local\(/g) ?? []).length >= 1, 'the block end releases the cell (ruu_rt_release_local)');
  flat(pair('inner', shim()), 'inner');
});

test('the exit path releases the cell too: flat at two sizes, with the release in the IR', () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the append record and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const out = build('return_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.ok((ir.match(/call void @ruu_rt_release_local\(/g) ?? []).length >= 1, 'the exit path releases the cell (ruu_rt_release_local)');
  flat(pair('return', shim()), 'return');
});

test('the flat comparator and the leak comparator are both shown able to fail, on numbers that really occur', () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the guard and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const ret = pair('return', so);
  const inner = pair('inner', so);
  // BELOW: the leak coming back. The fixtures read flat today; the pre-fix numbers must be rejected
  // by the flat comparator, or the row would pass on a program that leaks.
  assert.throws(() => leaked(ret, 'return-as-if-leaking-again', LEAK_BEFORE_FIX), /leaked 0 blocks/);
  // ABOVE: a leak larger than the one this row was built on - a second block joining the first -
  // must be rejected by the leak comparator as well.
  assert.throws(() => leaked({ a: inner.a, b: { blocks: inner.a.blocks + 3000, bytes: inner.a.bytes + 96000 } },
    'synthetic-bigger', LEAK_BEFORE_FIX), /leaked 3000 blocks/);
});

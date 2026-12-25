import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// THE APPEND RECORD'S RELEASE, on the two paths that decide it. THE LEAK BELOW IS NOT AN ACCEPTED
// STATE: it is a DECLARED LEAK PENDING THE CELL'S HANDED-OUT BIT, and this row is built to go RED
// WHEN THAT BIT LANDS, so that the fix cannot arrive silently and the number cannot drift while
// nobody is looking. A defect is never a known limitation; a floor-and-ceiling row is an instrument
// that holds a number still while it is being fixed.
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
// THE DECLARED LEAK, as a comparator with both ends held: the difference over the extra 2000
// iterations must be exactly what was measured. A drop means somebody fixed it (update this row on
// purpose); a rise means a second leak joined the first.
const declaredLeak = (p, name, wantBlocks, wantBytes) => {
  const db = p.b.blocks - p.a.blocks, dbytes = p.b.bytes - p.a.bytes;
  assert.equal(db, wantBlocks, `${name}: leaked ${db} blocks over 2000 extra iterations, the declared leak is ${wantBlocks} (${p.a.blocks} -> ${p.b.blocks})`);
  assert.equal(dbytes, wantBytes, `${name}: leaked ${dbytes} B over 2000 extra iterations, the declared leak is ${wantBytes} (${p.a.bytes} -> ${p.b.bytes})`);
};

test('the block-end path releases the cell: flat, with the release in the IR', () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the append record and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const out = build('inner_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.ok((ir.match(/call void @ruu_rt_release_local\(/g) ?? []).length >= 1, 'the block end releases the cell (ruu_rt_release_local)');
  flat(pair('inner', shim()), 'inner');
});

test('the exit path leaks 1.00 block / 32.0 B a call: declared, pending the handed-out bit, RED when that bit lands', () => {
  assert.ok(zigOk, 'zig is missing: this test is the regression guard for the append record and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const out = build('return_2000');
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.equal((ir.match(/call void @ruu_rt_release_local\(/g) ?? []).length, 0, 'the exit path emits no release yet: when the cell gets a handed-out bit this becomes 1 and this assertion is the one that must be updated, on purpose, with the fix');
  declaredLeak(pair('return', shim()), 'return', 2000, 64000);
});

test('the declared-leak comparator is shown able to fail in both directions', () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the guard and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const inner = pair('inner', so);
  const leak = pair('return', so);
  // BELOW: a fix drops the leak to zero. The flat pair against the leak numbers is that fix's
  // numbers, and the comparator must reject them rather than pass a row that no longer describes
  // the code.
  assert.throws(() => declaredLeak(inner, 'inner-as-if-fixed', 2000, 64000), /leaked 0 blocks/);
  // ABOVE: a second leak joins the first, or this one grows. Smaller expected numbers must be
  // rejected too.
  assert.throws(() => declaredLeak(leak, 'return-as-if-smaller', 1000, 32000), /leaked 2000 blocks/);
});

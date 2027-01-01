// A PAYLOAD-LESS enum local: `let e: E = E::A` in a loop, read through a match. The box is 8 B (the
// tag alone), and on this tree the binding is a CLONE of the construction, so the rule frees the
// clone each iteration and the box the literal allocated is stranded: 1.00 block / 8.00 B per pass.
//
// THIS ROW IS A LEAK AND IT IS PINNED AS ONE. It is pinned so the commit that stops cloning moves it,
// not so it reads clean. THE ROW THAT OWNS THE FIX is `maybeClone` in `enumConstruct`
// (compiler/backend/llvm.js), and this row moves to 0.00 block / 0.00 B per iteration when it lands;
// the assertion is exact in both directions, so an improvement is red here until this comment and
// the SLOPE below move with it, in the same commit. The cause is one line in `enumConstruct`: a Call construction is marked
// `$owned` by the takes pass and a unit-variant Path construction is not, so `maybeClone` copies the
// value the construction just allocated. The IR below is the evidence: `%t35 = call ptr
// @ruu_rt_alloc(i64 8)` and then `%t37 = call ptr @ruuh_clone_enum$3aE(ptr %t35)`, and the free at the
// end of the block takes the clone.
//
// MEASURED on 120e84b3 (`git archive 120e84b3`), host x86_64, --backend=llvm, --cap=args, counter
// tools/leak/mtrack_live.c preloaded, MALLOC_CHECK_=3 MALLOC_PERTURB_=170:
//   n=2,000: LIVE total=2,007 bytes=20,226, acc 2000
//   n=4,000: LIVE total=4,007 bytes=36,226, acc 4000
//   slope 1.00 block / 8.00 B per iteration
// The same number as `unit_plain_local` in tests/enum-box/README.md (1.00 block / 8.00 B, "the box
// goes; the 1.00 left is the clone"), which is the same site reached by a plain local instead of a
// match. Two fixtures, one cause: if a fix moves one and not the other, one of them is wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(root, 'tests/enum-box-free/enum_unit_variant_loop.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enumfree-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SLOPE = { blocks: 1, bytes: 8 };
const ACC = { 2000: 'acc 2000', 4000: 'acc 4000' };

test('a unit-variant enum local: the box goes, the clone is what is left', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the drop-side guard for the unit-variant box and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);

  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', FIXTURE, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const run = (k) => {
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '170' } });
    assert.equal(r.status, 0, `n=${k} exited ${r.status}: a double free shows up here - ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  const a = run(2000), z = run(4000);
  assert.equal(a.out, ACC[2000], 'the program must actually run its loop at n=2,000');
  assert.equal(z.out, ACC[4000], 'the program must actually run its loop at n=4,000');
  const blocks = (z.blocks - a.blocks) / 2000, bytes = (z.bytes - a.bytes) / 2000;
  assert.equal(blocks.toFixed(2), SLOPE.blocks.toFixed(2), `blocks per iteration ${blocks}: this is the clone site - the box goes and the clone stays. The commit that stops cloning a construction moves this number to 0.00 and says so`);
  assert.equal(bytes.toFixed(2), SLOPE.bytes.toFixed(2), `bytes per iteration ${bytes}: 8 B is the unit box's tag alone`);

  // The cause, in the tree's own output: the construction allocates and the binding takes a clone.
  const ll = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.ok(/ruuh_clone_enum\$3aE/.test(ll), 'no clone call in the IR: if a construction stopped being cloned, the slope above must be 0.00 in the same commit - move both or neither');
});

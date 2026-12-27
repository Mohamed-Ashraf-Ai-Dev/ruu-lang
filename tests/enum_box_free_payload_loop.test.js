// An enum local WITH A PAYLOAD owns its box: `let e: P = P::A(i)` in a loop, read through a match,
// is freed at the end of the block, so the loop's per-iteration slope is zero and stays zero.
//
// This is the drop side of the rule tests/enum_box_construction.test.js measures the construction of.
// The shape is the one #203 pinned and main did not keep: the binding is read by a MATCH, not by a
// field access, which is what makes `onlyResultReads` answer yes for an enum that is not a Result.
//
// MEASURED, not assumed, on 120e84b3 (`git archive 120e84b3`), host x86_64, --backend=llvm, --cap=args,
// counter tools/leak/mtrack_live.c preloaded, MALLOC_CHECK_=3 MALLOC_PERTURB_=170:
//   n=2,000: LIVE total=7 bytes=4,226, acc 1999000
//   n=4,000: LIVE total=7 bytes=4,226, acc 7998000
// THE ROW THAT OWNS THIS PIN is the any-enum box rule in compiler/backend/llvm.js ("THE BOX OF ANY
// ENUM LOCAL" - `enumTy.k === 'named' && enumTy.kind === 'enum'`), landed by de424013. Removing that
// rule turns this file red at 1.00 block / 16.00 B per iteration: taken by mutation on 120e84b3 (the
// condition forced to false, this file re-run), not quoted from a table. So the pin is a tripwire in
// both directions - a fix that frees the box twice shows up here too, because MALLOC_CHECK_=3 aborts.
//
// The SLOPE is what is asserted, and the absolute totals are deliberately not: the same fixture read
// 4,220 B on one allocator environment and 4,226 on another (#203's own header carries that
// correction), so a pinned total would be a pinned environment. The slope is the claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(root, 'tests/enum-box-free/enum_local_loop.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-enumfree-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

// Per iteration between n=2,000 and n=4,000.
const SLOPE = { blocks: 0, bytes: 0 };
const ACC = { 2000: 'acc 1999000', 4000: 'acc 7998000' };

test('an enum local with a payload frees its box every iteration', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the drop-side guard for the enum box and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);

  // One build, two runs: the fixture takes its iteration count from os::args(), so the two sizes are
  // the same program. --cap=args is required; without it the program refuses before its loop and a
  // block count taken from that run is the runtime's startup allocation, not this fixture's.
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
  assert.equal(blocks.toFixed(2), SLOPE.blocks.toFixed(2), `blocks per iteration ${blocks}: the box the construction allocates is owned by the binding and must be freed at the end of its block`);
  assert.equal(bytes.toFixed(2), SLOPE.bytes.toFixed(2), `bytes per iteration ${bytes}: the box is 16 B (8 tag + 8 payload), so a non-zero slope here is a stranded box`);

  // The IR half: this binding holds the construction itself. A clone call here is the shape the
  // unit-variant row pins, and it would strand the box this row is about.
  const ll = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.equal(/ruuh_clone_enum/.test(ll), false, 'the binding holds a clone of the construction, not the construction: the box the literal allocated is then stranded');
});

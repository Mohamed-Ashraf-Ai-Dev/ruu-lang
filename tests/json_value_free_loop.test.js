// A local bound to json::str(...) and read through a match: the shape the JsonValue rule is written
// for, and the row that says how far that rule is from existing on this tree.
//
// THIS ROW IS A LEAK AND IT IS PINNED AS ONE, at 3.00 blocks / 34.00 B per iteration. Nothing on this
// tree frees a JsonValue: `ruu_rt_json_free` appears zero times in compiler/backend/llvm.js and zero
// times in the emitted IR, so the runtime has no such function to call. What the loop allocates is
// the JsonValue `json::str` builds, the string inside it, and the CLONE the match takes
// (`%t38 = call ptr @ruuh_clone_enum$3aJsonValue(ptr %t37)`, a 24-byte box), and all three are
// stranded per pass.
//
// #203 carried a rule for this shape and measured 2.00 blocks / 29.00 B per iteration on its branch -
// one block fewer than this tree. That difference is not a regression to be argued about here: the
// branch added `ruu_rt_json_free` (declare, call site and C body), and this tree has none of it.
//
// MEASURED on 120e84b3 (`git archive 120e84b3`), host x86_64, --backend=llvm, --cap=args, counter
// tools/leak/mtrack_live.c preloaded, MALLOC_CHECK_=3 MALLOC_PERTURB_=170:
//   n=2,000: LIVE total=6,007 bytes=70,006, acc 6890
//   n=4,000: LIVE total=12,007 bytes=138,006, acc 14890
//   slope 3.00 blocks / 34.00 B per iteration
// THE ROW THAT OWNS THE FIX is the JsonValue drop: a `ruu_rt_json_free` in the runtime plus the
// emitter's call site. With #203's version of that rule this same shape read 2.00 blocks / 29.00 B
// per iteration on its branch, so that is where this row moves to if that rule is what lands - the
// 1.00 / 5.00 difference being the value's own box and its string, which the rule frees. It moves to
// 0.00 only if the match's clone is freed as well, which is a different row. Either way the commit
// that moves it moves this comment, the SLOPE below and the IR assertion at the bottom together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(root, 'tests/enum-box-free/json_local_loop.ruu');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-jsonfree-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SLOPE = { blocks: 3, bytes: 34 };
const ACC = { 2000: 'acc 6890', 4000: 'acc 14890' };

test('a json value local: nothing frees it on this tree', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this row is the JsonValue drop guard and must not be skipped silently');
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
  assert.equal(blocks.toFixed(2), SLOPE.blocks.toFixed(2), `blocks per iteration ${blocks}: the value, the string inside it and the match's clone are all stranded. A rule that frees the value moves this number; say which in the commit`);
  assert.equal(bytes.toFixed(2), SLOPE.bytes.toFixed(2), `bytes per iteration ${bytes}: 24 B JsonValue clone + 10 B of string payload over the two sizes measured`);

  // The rule does not exist here, and this is what "does not exist" looks like: no free call in the
  // IR, because the runtime has no function for it. When one is added, this flips and the slope above
  // must fall in the same commit.
  const ll = readFileSync(join(out, 'program.ll'), 'utf8');
  assert.equal(/ruu_rt_json_free/.test(ll), false, 'a JsonValue free appeared in the IR: the slope above must fall in the same commit - move both or neither');
});

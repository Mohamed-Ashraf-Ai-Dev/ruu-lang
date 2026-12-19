// THE THREE READ FORMS AS VALUE-AND-COUNT PAIRS, one row each. The field-read chain's step 2 made all
// three read paths hand the block on or keep it, and the numbers it produced were quoted as counts:
// 1.00 block / 32.00 B per iteration, then 0.00 once the element walk was granted. A COUNT ALONE IS NOT
// A CORRECTNESS MEASUREMENT - the first step-2 attempt printed garbage while hitting its number exactly,
// because this.frees() is per block and the release flushed at the inner block's end before the outer
// print ran: no abort, because the release frees a block that is then read. So every row here asserts
// the program's own printed value as well as the slope, at two sizes, under MALLOC_PERTURB_ so a block
// read after its free prints garbage rather than the same characters.
//
// The value is the sharpest half: each fixture reads the element's string field into a binding that
// outlives the container and prints it on the first iteration, so a free of a block the binding still
// points at shows up in that line. The count is the other half: 0.00 blocks / 0.00 B per iteration here,
// against 1.00 / 32.00 on a tree without the element walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-fieldread-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const FORMS = {
  field_read_bare:   { first: '1000xxxxxxxxxxxxxxxx', done: (n, acc) => `done field-read-bare ${n} acc ${acc}` },
  field_read_interp: { first: 'kept 1000xxxxxxxxxxxxxxxx', done: (n, acc) => `done field-read-interp ${n} acc ${acc}` },
  field_read_plus:   { first: 'kept 1000xxxxxxxxxxxxxxxx', done: (n, acc) => `done field-read-plus ${n} acc ${acc}` },
  field_read_binding: { first: '1000xxxxxxxxxxxxxxxx', done: (n, acc) => `done field-read-binding ${n} acc ${acc}` },
};
const N = 2000;

test('the three read forms: the value read back AND the per-iteration cost, at two sizes', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the guard for the read forms and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = join(tempDir(), 'mtrack.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const run = (name, k) => {
    const out = join(tempDir(), 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak', `${name}.ruu`), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `${name} at n=${k} exited ${r.status} - a free of a block the binding still reads shows up here: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `${name} at n=${k}: no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), lines: r.stdout.trim().split('\n') };
  };
  for (const [name, want] of Object.entries(FORMS)) {
    const a = run(name, N), z = run(name, N * 2);
    assert.equal(a.lines[0], want.first, `${name}: the value read out of the element at n=${N}: ${a.lines[0]}`);
    assert.equal(a.lines[a.lines.length - 1], want.done(N, 20 * N), `${name}: the program's own answer at n=${N}`);
    assert.equal(z.lines[z.lines.length - 1], want.done(N * 2, 40 * N), `${name}: the program's own answer at n=${N * 2}`);
    assert.equal(((z.blocks - a.blocks) / N).toFixed(2), '0.00', `${name}: blocks per iteration`);
    assert.equal(((z.bytes - a.bytes) / N).toFixed(2), '0.00', `${name}: bytes per iteration`);
  }
});

// THE ASSIGNMENT ROW (todo-01MA1YQEHZNS8WKGTTY8XPZGGN), as a value-and-count pair like the three above.
// Its shape is `out = ops` where `out` already held an owned block, then the source is re-pointed, then
// the local is returned - the line the row was found on. The count is 0.00 / 0.00 per iteration here and
// the value is the program's own accumulated answer, which is the half a count cannot see: a release that
// frees a block the caller still reads prints garbage under MALLOC_PERTURB_ and the acc stops matching.
test('the assignment row: the program\'s own answer AND the per-iteration cost, at two sizes', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  const so = join(tempDir(), 'mtrack2.so');
  const c = spawnSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const run = (k) => {
    const out = join(tempDir(), 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/vec_return_local_shape_d.ruu'), '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(join(out, 'program'), [String(k)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `exited ${r.status}: ${r.stdout}${r.stderr}`);
    const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
    assert.ok(m, `no counter line: ${r.stderr}`);
    return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
  };
  const a = run(N), z = run(N * 2);
  assert.equal(a.out, `done vec_return_local_shape_d ${N} acc 1999000`, 'the program\'s own answer at n=2000');
  assert.equal(z.out, `done vec_return_local_shape_d ${N * 2} acc 7998000`, 'the program\'s own answer at n=4000');
  assert.equal(((z.blocks - a.blocks) / N).toFixed(2), '0.00', 'blocks per iteration');
  assert.equal(((z.bytes - a.bytes) / N).toFixed(2), '0.00', 'bytes per iteration');
});

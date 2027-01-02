// The optional-return ownership rows, pinned as they are on 720d8317 so a fix has to move a number
// and say why. These are DECLARED LEAKS, not passes: each test asserts the current cost, which is why
// it is green, and the commit that closes one of them changes its pin in the same commit with the
// before and after in the message.
//
// The three rows, measured at n=500 and n=1000 with the exact counter, all on 720d8317:
//   opt_struct_discard  a callee builds a six-scalar struct into a ?H, the caller unwraps it with ??
//                       and discards it          3.00 blocks / 104.004 B per iteration
//   opt_struct_match    the same shape matched on instead of unwrapped
//                                                3.00 blocks / 104.004 B per iteration
//   opt_vec_payload     the optional's payload owns a Vec
//                                                5.00 blocks / 128.004 B per iteration
// The match row exists to answer a question rather than to add a shape: if the gate were only about
// the ?? desugaring the two numbers would differ, and they are identical to the byte. So the leak is
// in how an optional's payload is owned, not in which syntax consumes it.
//
// Each fixture prints a sink that depends on the loop's work, so a compiler that deleted the loop
// cannot pass by printing the right shape, and the printed answer is asserted before the slope.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/opt-payload');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-opt-payload-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(name, rounds, so) {
  const d = tempDir();
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`),
    '--backend=llvm', '--module-root=compiler/stdruu', `--out=${out}`, '--cap=args'], { cwd: root, encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [String(rounds)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} at ${rounds} exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

function slope(name, so) {
  const a = run(name, 500, so), b = run(name, 1000, so);
  return { blocks: (b.blocks - a.blocks) / 500, bytes: (b.bytes - a.bytes) / 500, out: b.out };
}

const ROWS = [
  { name: 'opt_struct_discard', out: 'r1 1000 sink 499500', blocks: 3, bytes: 104 },
  { name: 'opt_struct_match', out: 'r3 1000 sink 499500', blocks: 3, bytes: 104 },
  { name: 'opt_vec_payload', out: 'r4 1000 sink 499500', blocks: 5, bytes: 128 },
];

test('the optional-return rows cost what they cost today, and the pin says so', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: these pins are the record of a measured leak and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  for (const row of ROWS) {
    const s = slope(row.name, so);
    assert.equal(s.out, row.out, `${row.name}: the program answer moved - the loop's work changed, so the slope means nothing`);
    assert.equal(s.blocks, row.blocks,
      `${row.name}: the declared leak moved from ${row.blocks} blocks per iteration to ${s.blocks}. If a fix did that, change this pin in the same commit and say which fixture moved and from what to what; if nothing did, the fixture changed.`);
    assert.ok(Math.abs(s.bytes - row.bytes) <= 1,
      `${row.name}: the declared byte cost moved from ${row.bytes} to ${s.bytes} B per iteration`);
  }
});

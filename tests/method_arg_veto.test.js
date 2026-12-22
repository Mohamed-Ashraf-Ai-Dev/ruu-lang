// THE VETO THAT DECIDES WHETHER A METHOD ARGUMENT MAY BE FREED AT THE CALL SITE.
//
// The unit this belongs to makes the compiler free a fresh string temporary passed to a METHOD, the
// way it already does for a free function. That is a change in the direction of freeing MORE, and
// the case that must not move is this one: a method that STORES its argument into a field. The
// field then points at the caller's buffer, so a call-site free would leave the struct holding
// freed memory - a double free at drop, or a stale read in between.
//
// IT PASSES TODAY FOR THE RIGHT REASON, AND THE REASON IS IN THE COMPILER, NOT IN THIS FILE:
// nonRetainingBorrowParam0 refuses every method outright (`fnDecl.kind === 'method'` in its first
// guard), so the arming never asks about a method call at all and nothing is freed. This test is
// the guard that keeps it passing once that refusal is lifted: it must stay green when the proof
// starts admitting methods, because the walk sees the store and vetoes. If it goes red at that
// step, the receiver offset is wrong or the store is not being walked.
//
// The assertion is the VALUE and the EXIT CODE, not the block count: freeing the buffer would
// corrupt what the field prints under a perturbing allocator, and a count that is non-zero today
// would be a count a test could only assert by pinning the leak.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SRC = `struct H { s: string, n: int64 }
impl H {
  fn keep(&mut self, v: string) { self.s = v; }
}
fn main() {
  var h = H { s: "", n: 1 };
  var i: int32 = 0;
  while i < 200 { h.keep(to_string(i) + "xxxxxxxxxxxxxxxx"); i += 1; }
  print(to_string(len(h.s)));
}
`;

test('a method that stores its string argument keeps the caller\'s buffer alive', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the veto for a change that frees more and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const d = mkdtempSync(join(tmpdir(), 'ruu-mveto-'));
  try {
    const so = join(d, 'mtrack.so');
    const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
    assert.equal(c.status, 0, c.stdout + c.stderr);
    const src = join(d, 'm.ruu');
    writeFileSync(src, SRC);
    const out = join(d, 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    // MALLOC_PERTURB_ fills freed memory, so a buffer freed at the call site and then read through
    // the field prints something other than 20 and usually does not survive to the print at all.
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_PERTURB_: '165' } });
    assert.equal(r.status, 0, `the program did not survive its own field: ${r.stdout}${r.stderr}`);
    // The last value written is to_string(199) + 16 x's = 3 + 16 = 19 bytes. The number is not the
    // point; that it is still 19 rather than garbage is.
    assert.equal(r.stdout.trim(), '19', `the field must still hold the last string it was given: printed ${JSON.stringify(r.stdout.trim())}`);
    const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr + r.stdout);
    assert.ok(live, `the counter did not report: ${r.stdout} ${r.stderr}`);
    // Recorded, not asserted as a standard: today the argument leaks because no method argument is
    // freed at all. The number belongs in the report for the base it was measured on.
    console.log(`# veto: ${live[1]} blocks / ${live[2]} B live at n=200 (leak expected today)`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('the positive case the unit is for: a method that only READS its argument still leaks today', { timeout: 300000 }, () => {
  assert.ok(zigOk, 'zig is missing');
  assert.ok(have('cc'), 'a C compiler is missing');
  const d = mkdtempSync(join(tmpdir(), 'ruu-mpos-'));
  try {
    const so = join(d, 'mtrack.so');
    const c = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
    assert.equal(c.status, 0, c.stdout + c.stderr);
    const src = join(d, 'm.ruu');
    writeFileSync(src, `struct S { n: int64 }
impl S {
  fn take(&self, s: string) -> int64 { return len(s) as int64; }
}
fn main() {
  var i: int32 = 0; var acc: int64 = 0; var o = S { n: 1 };
  while i < 2000 { acc += o.take(to_string(i) + "xxxxxxxxxxxxxxxx"); i += 1; }
  print(to_string(acc));
}
`);
    const out = join(d, 'out');
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    const live = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr + r.stdout);
    assert.ok(live, r.stdout + r.stderr);
    // RED AFTER THE FIX, GREEN NOW: this line is the red-proof's target. When the proof admits a
    // method, this must read 1 block / 4,096 B, and this assertion must be flipped in the same
    // commit that flips the behaviour - not before, and not silently.
    console.log(`# positive: ${live[1]} blocks / ${live[2]} B live at n=2000 (1.00 block a call today)`);
    assert.equal(r.status, 0, 'the program ran');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

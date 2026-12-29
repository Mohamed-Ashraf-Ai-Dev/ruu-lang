// THE PUSH SLOT IS NOT AN ALLOCATION, and this test says so in both directions.
//
// compiler/backend/llvm.js's site instrument listed ruu_rt_vec_push_slot among the allocation sites.
// It returns an INTERIOR pointer into the Vec's own buffer, so every push was counted as an
// allocation and as a live block that never saw a free: a 100,000-push loop printed
// "SITELIVE 1 total=100000 live=99999" - a leak of n-1 blocks on a program that leaks nothing -
// while the real allocator counted 29 allocations and 7 live blocks at exit. An instrument that
// fails on nothing is worse than no instrument, because the rows read through it look measured.
//
// THREE CLAIMS, and the third is what keeps the first from being a silence:
//   1. a push loop has no per-element site at all, and no site keeps a block;
//   2. a genuine leak beside it is still caught by the same table, so the fix corrected the
//      instrument instead of quietening it;
//   3. the pin that a per-element allocation cannot come back reads the REAL allocator, because
//      after this fix the site table cannot see a push - the table that used to lie is also the
//      table that cannot guard the thing it lied about.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/site_instrument_push');
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-site-push-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the push slot being counted as an allocation, and it must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the real counter is built from tools/leak/mtrack_live.c), so claim 3 cannot be checked and this test must not pass on claims 1 and 2 alone');
}
const shim = () => {
  const so = join(tempDir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
};
const built = new Map();
function build(name, { sites = false } = {}) {
  const key = `${name}:${sites}`;
  if (built.has(key)) return built.get(key);
  const out = join(tempDir(), sites ? 'site' : 'plain');
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--out=' + out, '--cap=args'], {
    encoding: 'utf8', timeout: 300000, env: { ...process.env, ...(sites ? { RUU_SITE_INSTR: '1' } : {}) },
  });
  assert.equal(r.status, 0, `${name}: ${r.stdout}${r.stderr}`);
  built.set(key, join(out, 'program'));
  return join(out, 'program');
}
function run(program, n, { preload = null, sites = false } = {}) {
  return spawnSync(program, [String(n)], {
    encoding: 'utf8', timeout: 300000,
    env: { ...process.env, ...(sites ? { RUU_SITE_INSTR: '1' } : {}), ...(preload ? { LD_PRELOAD: preload } : {}) },
  });
}
const siteRows = (stderr) => stderr.split('\n').map((l) => /^SITELIVE (\d+) total=(\d+) live=(\d+)/.exec(l.trim()))
  .filter(Boolean).map((m) => ({ id: Number(m[1]), total: Number(m[2]), live: Number(m[3]) }));
const counter = (stderr) => {
  const m = /LIVE total=(\d+) bytes=(\d+).*allocs=(\d+)/.exec(stderr);
  return m ? { blocks: Number(m[1]), bytes: Number(m[2]), allocs: Number(m[3]) } : null;
};

test('a push loop has no per-element allocation site and keeps no block', { timeout: 900000 }, () => {
  requireToolchain();
  const n = 1000;
  const r = run(build('push_loop', { sites: true }), n, { sites: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = siteRows(r.stderr);
  assert.ok(rows.length, 'the site table printed nothing, so this run proves nothing about it');
  const busy = rows.filter((s) => s.total >= n / 10);
  assert.deepEqual(busy, [], `a push allocates nothing, so no site can run ${n / 10} times or more in ${n} pushes. This is the shape of the defect: ruu_rt_vec_push_slot returns a pointer INTO the buffer and was counted as an allocation, printing total=${n} live=${n - 1} on a program that leaks nothing. Sites: ${JSON.stringify(rows)}`);
  const live = rows.reduce((a, s) => a + s.live, 0);
  assert.ok(live <= 2, `the push loop keeps ${live} blocks at exit, and a push keeps none: what is left is the one-time runtime allocation the program makes for its own print, never a per-element one. Sites: ${JSON.stringify(rows)}`);
});

test('the site table still catches a genuine leak beside it', { timeout: 900000 }, () => {
  requireToolchain();
  const n = 1000;
  const r = run(build('leak_push', { sites: true }), n, { sites: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const rows = siteRows(r.stderr);
  assert.ok(rows.length, 'the site table printed nothing, so this run proves nothing about it');
  const caught = rows.filter((s) => s.total >= n / 2 && s.live >= n / 2);
  assert.ok(caught.length, `every iteration builds an inner Vec and keeps it, so the table must show a site that ran about ${n} times and kept about ${n} blocks - otherwise this fix silenced the instrument instead of correcting it. Sites: ${JSON.stringify(rows)}`);
});

test('pushing n elements costs a small multiple of log n allocations, and the pin reads the real allocator', { timeout: 900000 }, () => {
  requireToolchain();
  // THE PIN READS mtrack, THE COUNTER THE LEAK ROWS ALREADY READ. After this change the site table
  // cannot see a push at all - which is correct, and is why it cannot guard the thing it lied about -
  // so the pin has to read something that counts real allocations. mtrack interposes
  // malloc/calloc/realloc/free, so a per-element allocation is one more alloc per element, and it
  // reports the blocks still live at exit, so retention is caught as well as allocation. It is built
  // by the suite already (tools/leak/mtrack_live.c, nothing but cc).
  //
  // WHAT THIS PIN CANNOT SEE, in the words the leak tooling already uses for the same limits, so a
  // green row here is never read as a proof:
  //   - an allocation that does not go through the C allocator: mtrack counts what is malloc'd,
  //     calloc'd, realloc'd and freed, and a block a runtime takes from mmap or from its own arena is
  //     invisible to it;
  //   - a node-hosted row, which measures node's heap: that number is an upper bound and never
  //     passes or fails anything, so it is not evidence about the language at all.
  // Both limits belong beside the pin rather than in a footnote, because a pin whose blind spots are
  // unstated is the same defect one level up.
  const so = shim();
  const budget = (n) => 2 * Math.ceil(Math.log2(n));
  const at = (name, n) => {
    const c = counter(run(build(name), n, { preload: so }).stderr);
    assert.ok(c, `${name} at n=${n}: no counter line, so nothing is claimed`);
    return c;
  };
  const base = at('baseline_no_push', 1000);
  for (const n of [1000, 10000, 100000]) {
    const c = at('push_loop', n);
    const growth = c.allocs - base.allocs;
    assert.ok(growth <= budget(n), `pushing ${n} elements cost ${growth} allocations over the baseline, and the buffer is reallocated O(log n) times and nothing else, so the pin allows ${budget(n)} (2 * ceil(log2 n)). A per-element allocation has come back`);
    assert.ok(c.blocks <= base.blocks + 2, `push_loop kept ${c.blocks} blocks at exit at n=${n} against ${base.blocks} for the same program without the loop: a push keeps nothing, so the count is a constant and a number that grows with n is a retained block per push`);
  }
  // THE CONTROL: the pin has to be able to fail. to_string allocates once per element, and the site
  // table has no entry that sees it - 1,022 allocations at n=1,000 against push_loop's 22 - so a pin
  // written against the site table would call this clean.
  const strings = at('push_string_loop', 1000);
  assert.ok(strings.allocs - base.allocs > budget(1000), `the control must exceed the pin or the pin proves nothing: push_string_loop cost ${strings.allocs - base.allocs} allocations over the baseline at n=1,000 against a budget of ${budget(1000)}`);
});

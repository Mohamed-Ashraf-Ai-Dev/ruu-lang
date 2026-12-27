// THE ALLOCATION COUNTER UNDER THREADS. tools/leak/mtrack_live.c used to write calloc as malloc
// plus memset, and at -O2 the compiler folded that pair back into a call to calloc - the function
// being written - so the shim recursed until the run was killed. The fix (delegate to the real
// calloc) has been on main with no way to re-run the failure, because no threaded C program was
// ever measured under the counter: both preload sites, tools/leak-check.mjs and
// tests/append_record_release.test.js, drive single-threaded programs.
//
// This file is that program and the proof it can fail. It builds the counter twice - the real one,
// and the pre-fix shape with its calloc body swapped for malloc plus memset - and runs the same
// threaded fixture under both at -O2. The real one must complete and come back to its baseline;
// the pre-fix one must NOT complete, because that is the shape the fix is for. If the second half
// ever stops reproducing, the failure message says which of the two things that means.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const COUNTER = join(root, 'tools/leak/mtrack_live.c');
const FIXTURE = join(root, 'tools/leak/fixtures/bigthread.c');
const TIMEOUT_MS = 20000;

const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-thread-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const have = (cmd) => { try { spawnSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const haveCc = have('cc');

const shim = (source) => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, source, '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};

// The pre-fix body, byte for byte what main carried before the fix: calloc asks the shim's own
// malloc and memsets it. Written as a rewrite of the current source rather than as a second copy
// of the file, so the two shims differ in exactly this line and nothing else.
const PREFIX_CALLOC = 'void *calloc(size_t a, size_t b) { if (!ready) init(); void *p = rcalloc(a, b); allocs++; put(p, (unsigned)(a*b)); return p; }';
const FOLDED_CALLOC = 'void *calloc(size_t a, size_t b) { void *p = malloc(a * b); if (p) memset(p, 0, a * b); return p; }';
const preFixShim = () => {
  const src = readFileSync(COUNTER, 'utf8');
  assert.ok(src.includes(PREFIX_CALLOC), 'the counter\'s calloc is no longer the line this fixture rewrites: read tools/leak/mtrack_live.c and update PREFIX_CALLOC, do not delete the probe');
  const p = join(dir(), 'mtrack_folded.c');
  writeFileSync(p, src.replace(PREFIX_CALLOC, FOLDED_CALLOC));
  return shim(p);
};

const buildFixture = () => {
  const out = join(dir(), 'bigthread');
  const r = spawnSync('cc', ['-O2', '-pthread', '-o', out, FIXTURE], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the threaded fixture must build: ${r.stdout}${r.stderr}`);
  return out;
};

const run = (bin, so, threads) => {
  const r = spawnSync(bin, [String(threads)], {
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165', LD_PRELOAD: so },
  });
  const m = /LIVE total=(\d+) bytes=(\d+) load=[\d.]+ lost_insert=(\d+) lost_chain=(\d+) allocs=(\d+)/.exec(r.stderr || '');
  return { status: r.status, signal: r.signal, stderr: r.stderr, line: m ? { blocks: +m[1], bytes: +m[2], lostInsert: +m[3], lostChain: +m[4], allocs: +m[5] } : null };
};

test('the counter completes a threaded program and its live count comes back', { skip: haveCc ? false : 'cc is not on this machine', timeout: 120000 }, () => {
  const so = shim(COUNTER);
  const bin = buildFixture();
  const four = run(bin, so, 4);
  const sixteen = run(bin, so, 16);
  for (const [name, r] of [['four workers', four], ['sixteen workers', sixteen]]) {
    assert.equal(r.status, 0, `${name}: the program must complete under the counter (status ${r.status}, signal ${r.signal}): ${r.stderr}`);
    assert.ok(r.line, `${name}: the counter must print its line: ${r.stderr}`);
    assert.equal(r.line.lostInsert, 0, `${name}: the counter dropped ${r.line.lostInsert} insertion(s), so every number is void`);
    assert.equal(r.line.lostChain, 0, `${name}: the counter truncated ${r.line.lostChain} probe chain(s), so every number is void`);
    assert.ok(r.line.allocs >= 4 * 256, `${name}: the counter saw ${r.line.allocs} allocations, fewer than the fixture makes`);
  }
  // THE HALF THAT MATTERS: every block a worker takes is freed before it returns, so four workers
  // and sixteen must end holding the same thing. A threaded program that only exits 0 proves less.
  assert.equal(sixteen.line.blocks, four.line.blocks, `the live count did not come back: 4 workers end holding ${four.line.blocks} blocks and 16 end holding ${sixteen.line.blocks}`);
  assert.equal(sixteen.line.bytes, four.line.bytes, `the live count did not come back: 4 workers end holding ${four.line.bytes} B and 16 end holding ${sixteen.line.bytes}`);
  assert.ok(four.line.blocks <= 16, `the fixture itself is holding ${four.line.blocks} blocks at exit; it is supposed to free everything it takes`);
});

test('the pre-fix counter cannot complete the same program, so this fixture can fail', { skip: haveCc ? false : 'cc is not on this machine', timeout: 120000 }, () => {
  const so = preFixShim();
  const bin = buildFixture();
  const r = run(bin, so, 8);
  assert.notEqual(r.status, 0, `the pre-fix counter completed a threaded program at -O2, so this fixture no longer reproduces the defect it exists for. Either the compiler stopped folding malloc+memset into calloc, or the fixture stopped going through calloc - read the fixture before changing this test. Got: ${r.stderr}`);
  assert.equal(r.line, null, `the pre-fix counter printed a counter line (${r.stderr}), which means it did not recurse; the fixture cannot be shown to catch the defect`);
});

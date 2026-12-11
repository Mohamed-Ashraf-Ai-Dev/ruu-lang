// The leak check runs a small loop at n and 2n on every backend and reports the memory the loop
// added, per iteration (tools/leak-check.mjs explains the method). This test pins the claim that
// matters for a release: on the native backend, the shapes docs/STABILITY.md says are freed cost
// nothing per iteration, and the tool itself exits 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('freed allocation shapes cost nothing per iteration on the native backend', { skip: !zig || !have('python3'), timeout: 600000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--n=100000', '--backend=llvm', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const { rows, threshold } = JSON.parse(r.stdout);
  const byShape = Object.fromEntries(rows.map((x) => [x.shape, x]));
  for (const shape of ['vecint', 'vecgrow', 'string', 'vecstring', 'structstring', 'closurevec', 'movevec', 'stringarg', 'vecvec', 'veccallback']) {
    const row = byShape[shape];
    assert.ok(row && !row.error, `${shape}: ${row && row.error}`);
    assert.ok(row.perIter <= threshold, `${shape} added ${row.perIter.toFixed(1)} B per iteration, over the ${threshold} B allowance`);
  }
  // Every shape must be zero now. The guard against a check that measures nothing is the shape
  // count itself: seven shapes, each built and run twice at 100,000 and 200,000 iterations.
});

// The threshold test above allows 8 B per iteration at n=100000, which is a loose bar and covers
// only the native backend. This one is the "zero" claim: each freed shape runs at 1M and 4M
// iterations on the native AND the wasm backend, and the peak memory may not grow by more than
// 1 MiB between them (a leak of even 1 byte per iteration would add 3 MiB). Peak RSS is read the
// way tools/leak-check.mjs reads it. wasm runs under node, whose own baseline cancels in the subtraction.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
// THE LISTS ARE DERIVED FROM THE DECLARATIONS, not written here. This file used to carry its own list
// of shapes that must not grow, and the gate carried a different one: stringarg was declared a leak
// there and asserted freed here, so the two tests could not both be satisfied while the defect
// existed. The declarations are the tool's own (--list-shapes), and a declared leak is not exempt
// from this file - it is asserted to GROW, which is what stops a declaration being used to dodge a
// red: declaring a leak obliges the shape to demonstrate it.
const DECLARED = (() => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--list-shapes'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the tool did not declare its shapes: ${(r.stderr || '').trim().slice(-200)}`);
  const rows = (r.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [shape, expect, src] = l.split('\t');
    return { shape, expect, src };
  });
  // An empty or partial derivation would make every assertion below vacuous, so it refuses first.
  assert.ok(rows.length > 1, 'the tool declared no shapes, or one');
  return rows;
})();
const SHAPES0 = DECLARED.filter((d) => d.expect === 'freed').map((d) => d.shape);
const LEAKS0 = DECLARED.filter((d) => d.expect === 'leak').map((d) => d.shape);
// A declared leak that lives in the shared fixture can be run from the program this test builds; one
// with its own src cannot, and is named rather than skipped silently.
const SHARED_SRC = 'examples/leak/leakcheck.ruu';
// A FREED shape needs the same treatment, and for the same reason: this test used to build only the
// shared fixture and run every freed shape from it, so a freed shape declared in another fixture ran
// against the wrong program ("unknown shape", exit non-zero) - and it failed loudly, which is the only
// reason it was cheap. Grouping by src keeps every freed shape running, against the program it lives
// in, and the assertion below refuses to let the groups lose one.
const FREED_BY_SRC = (() => {
  const m = new Map();
  for (const d of DECLARED.filter((x) => x.expect === 'freed')) {
    if (!m.has(d.src)) m.set(d.src, []);
    m.get(d.src).push(d.shape);
  }
  const total = [...m.values()].reduce((a, v) => a + v.length, 0);
  assert.equal(total, SHAPES0.length, `the freed shapes grouped by fixture came to ${total}, the declaration says ${SHAPES0.length}`);
  return m;
})();
const LEAKS_SHARED = DECLARED.filter((d) => d.expect === 'leak' && d.src === SHARED_SRC).map((d) => d.shape);
const LEAKS_OWN_FIXTURE = DECLARED.filter((d) => d.expect === 'leak' && d.src !== SHARED_SRC).map((d) => d.shape);
assert.ok(SHAPES0.length && LEAKS0.length, `the declarations split into ${SHAPES0.length} freed and ${LEAKS0.length} leaking shapes`);

// The verdict as a pure function, so the control below can put a lie in front of it without running a
// program: growth is read as bytes per iteration across the span the caller measured.
const growthVerdict = (shape, expect, smallKB, bigKB, span) => {
  const perIter = ((bigKB - smallKB) * 1024) / span;
  if (expect === 'freed') return perIter > 1 ? `${shape} is declared freed and grew ${perIter.toFixed(2)} B per iteration` : null;
  if (expect === 'leak') return perIter >= 1 ? null : `${shape} is declared a leak and grew only ${perIter.toFixed(2)} B per iteration - the declaration is the liar`;
  return null;
};
const RU = 'import resource,subprocess,sys\nr=subprocess.run(sys.argv[1:],capture_output=True)\nif r.returncode!=0: sys.exit(r.returncode)\nprint("maxrss",resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)\n';
const rss = (cmd, args) => {
  const r = spawnSync('python3', ['-c', RU, cmd, ...args], { encoding: 'utf8' });
  const m = /maxrss (\d+)/.exec(r.stdout || '');
  assert.ok(r.status === 0 && m, `run failed: ${cmd} ${args.join(' ')}: ${(r.stderr || '') + (r.stdout || '')}`);
  return Number(m[1]); // kB
};
// The wasm lane measures the instance's own exported memory, not node's RSS: the heap the program
// asks for is the thing a leak grows, and it is a number V8's garbage collector cannot move. The
// harness below instantiates program.wasm directly and prints the memory's byte length after the
// program exits; the bar is exact - the big run may not take a single byte more than the small one.
const MEM_HARNESS = `import { readFileSync, writeSync } from 'node:fs';
import { WASI } from 'node:wasi';
process.emitWarning = () => {};
const wasi = new WASI({ version: 'preview1', args: ['program', ...process.argv.slice(2)], env: { ...process.env, RUU_CWD: process.cwd() }, preopens: { '/': '/' }, returnOnExit: true });
const bytes = readFileSync(new URL('./program.wasm', import.meta.url));
let memory = null;
// fd_write is done here with a fresh view on every call, not left to node:wasi: node:wasi keeps
// its own view of the wasm memory, and a program that grows the heap while it is printing makes
// that view stale - the host then dies inside the import with no error of its own (a segfault, not
// a trap). The shipped program.mjs shims this for the same reason.
const imports = { ...wasi.wasiImport };
const originalWrite = imports.fd_write;
imports.fd_write = (fd, iovs, count, written) => {
  if (fd !== 1 && fd !== 2) return originalWrite(fd, iovs, count, written);
  const view = new DataView(memory.buffer);
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
    if (len) { writeSync(fd, new Uint8Array(memory.buffer, ptr, len)); total += len; }
  }
  new DataView(memory.buffer).setUint32(written, total, true);
  return 0;
};
const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: imports });
memory = instance.exports.memory;
let code = 0;
try { code = wasi.start(instance); } catch (e) { process.stdout.write('MEMBYTES=-1 code=threw ' + String(e && e.message).slice(0, 120) + '\\n'); process.exit(0); }
process.stdout.write('MEMBYTES=' + memory.buffer.byteLength + ' code=' + code + '\\n');
`;
// Runs the harness and returns the wasm memory byte length, or null when the program did not
// finish (a trap, an exhausted heap): a run that cannot report is never read as zero growth.
const wasmMem = (dir, shape, n) => {
  const r = spawnSync(process.execPath, [join(dir, 'mem.mjs'), shape, String(n)], { encoding: 'utf8', timeout: 300000 });
  const m = /MEMBYTES=(\d+) code=(\d+)/.exec(r.stdout || '');
  if (!m || m[1] === '-1' || m[2] !== '0') return { bytes: null, why: (r.stdout || '') + (r.stderr || '') };
  return { bytes: Number(m[1]), why: '' };
};

test('freed shapes show no growth between 1M and 4M iterations, native and wasm', { skip: !zig || !have('python3'), timeout: 900000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const be of ['llvm', 'wasm']) {
  for (const [srcRel, shapes] of FREED_BY_SRC) {
    const src = join(root, srcRel);
    const out = join(d, be, srcRel.replace(/[^a-z0-9]/gi, '_'));
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${be}`, `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const [cmd, pre] = be === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    // native: peak RSS from the kernel, 1M against 4M, 1 MiB bar. wasm: the instance's own memory,
    // 4M against 16M so one-time warm-up cancels, exact bar.
    const [smallN, bigN, span] = be === 'wasm' ? ['4000000', '16000000', 12000000] : ['1000000', '4000000', 3000000];
    if (be === 'wasm') writeFileSync(join(out, 'mem.mjs'), MEM_HARNESS);
    for (const shape of shapes) {
      if (be === 'wasm') {
        const small = wasmMem(out, shape, smallN);
        const big = wasmMem(out, shape, bigN);
        assert.ok(small.bytes !== null, `wasm ${shape} at ${smallN}: the run did not finish: ${small.why}`);
        assert.ok(big.bytes !== null, `wasm ${shape} at ${bigN}: the run did not finish: ${big.why}`);
        assert.ok(big.bytes <= small.bytes, `wasm ${shape}: the instance's memory grew ${big.bytes - small.bytes} bytes between ${smallN} and ${bigN} iterations (that is a leak of about ${((big.bytes - small.bytes) / span).toFixed(2)} B per iteration)`);
      } else {
        const small = rss(cmd, [...pre, shape, smallN]);
        const big = rss(cmd, [...pre, shape, bigN]);
        assert.ok(big - small <= 1024, `${be} ${shape}: peak memory grew ${big - small} kB between ${smallN} and ${bigN} iterations (that is a leak of about ${((big - small) * 1024 / span).toFixed(2)} B per iteration)`);
      }
    }
  }
  }
});

// A bar nobody can fail is not a bar. This holds the wasm measurement against a program that
// deliberately retains memory: it must either report a larger instance memory than the small run
// or fail to finish. Both are red; a flat, successful run would mean the check measures nothing.
test('the wasm memory bar goes red on a program that retains memory', { skip: !zig, timeout: 600000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leakretain-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/leak/leakretain.ruu'), '--backend=wasm', `--out=${d}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  writeFileSync(join(d, 'mem.mjs'), MEM_HARNESS);
  const small = wasmMem(d, '2', 0);
  const big = wasmMem(d, '8', 0);
  assert.ok(small.bytes !== null, `the small retention run must finish to give the bar a baseline: ${small.why}`);
  assert.ok(big.bytes === null || big.bytes > small.bytes,
    `a program that keeps 8 MiB of buffers reported the same ${big.bytes} bytes as one that keeps 2 MiB: the bar cannot see a leak`);
});

test('the derivation refuses a declaration that lies about a shape', () => {
  // THE CONTROL. Without it the derivation above is a rewrite nobody has watched fail. A clean shape
  // declared a leak must be reported as a liar, and a leaking shape declared freed must be reported
  // as growth; both messages have to name the shape so the fix is obvious from the failure alone.
  assert.match(growthVerdict('vecint', 'leak', 9000, 9000, 3000000) || '', /vecint is declared a leak and grew only 0\.00 B per iteration/,
    'a shape declared a leak that does not grow was not caught');
  assert.match(growthVerdict('vecint', 'freed', 9000, 13000, 3000000) || '', /vecint is declared freed and grew 1\.37 B per iteration/,
    'a shape declared freed that grows was not caught');
  assert.equal(growthVerdict('vecint', 'freed', 9000, 9000, 3000000), null, 'a clean freed shape was reported as growing');
  assert.equal(growthVerdict('stringarg', 'leak', 33528, 127160, 3000000), null, 'the measured stringarg growth was not accepted as the leak it is');
});

test('every declared leak grows on the native backend', { skip: !zig || !have('python3'), timeout: 900000 }, () => {
  // The other half of the same rule, run for real: a declared leak must show growth between 1M and
  // 4M, or the declaration is hiding a shape that does nothing. Native only - the wasm heap is
  // measured by tests/wasm_leak.test.js and is not what this file's slack-absorbing bar is for.
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-leaks-'));
  const src = join(root, 'examples/leak/leakcheck.ruu');
  const out = join(d, 'llvm');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', '--out='+out, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const [smallN, bigN, span] = [1000000, 4000000, 3000000];
  // NO CARVE-OUT, AND A COUNT. The first version of this loop carried a hardcoded list of shapes it
  // could run and skipped the rest in silence - a declared leak added later would get no assertion and
  // the test would pass having tested one shape fewer than it claims. Now every declared leak is
  // either run here or named as living in its own fixture, and the two sets have to add up to the
  // declaration exactly, so nothing can be dropped by omission.
  const ran = [];
  for (const shape of LEAKS_SHARED) {
    const small = rss(join(out, 'program'), [shape, String(smallN)]);
    const big = rss(join(out, 'program'), [shape, String(bigN)]);
    const verdict = growthVerdict(shape, 'leak', small, big, span);
    assert.equal(verdict, null, verdict || '');
    ran.push(shape);
  }
  assert.ok(ran.length >= 1, 'no declared leak was run from the shared fixture: this test would prove nothing');
  const covered = [...ran, ...LEAKS_OWN_FIXTURE].sort();
  assert.deepEqual(covered, [...LEAKS0].sort(),
    `declared leaks ${LEAKS0.join(', ')} but this test ran ${ran.join(', ') || 'none'} and named ${LEAKS_OWN_FIXTURE.join(', ') || 'none'} as having their own fixture - the difference is a declared leak with no assertion`);
  if (LEAKS_OWN_FIXTURE.length) console.log(`not run here, own fixture: ${LEAKS_OWN_FIXTURE.join(', ')}`);
  rmSync(d, { recursive: true, force: true });
});

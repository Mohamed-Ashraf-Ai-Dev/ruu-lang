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
  for (const shape of FREED_SHAPES) {
    const row = byShape[shape];
    assert.ok(row && !row.error, `${shape}: ${row && row.error}`);
    assert.ok(row.perIter <= threshold, `${shape} added ${row.perIter.toFixed(1)} B per iteration, over the ${threshold} B allowance`);
  }
  // THE DECLARED LEAKS ARE JUDGED HERE TOO, by the counter rather than by peak RSS: each must still
  // be declared `expect: 'leak'` in tools/leak/shapes.mjs and must still count at least the bytes per
  // iteration this file declares for it. When the defect is fixed the counted rate falls to zero and
  // this goes red naming the todo that closed, which is the moment somebody moves the shape back to
  // FREED_SHAPES. A shape deleted from the lists instead would have lost its coverage silently.
  for (const d of DECLARED_LEAKS) {
    const row = byShape[d.shape];
    assert.ok(row && !row.error, `${d.shape}: ${row && row.error}`);
    assert.equal(row.expect, 'leak', `${d.shape} is declared a leak in this file and expect '${row.expect}' in tools/leak/shapes.mjs: the two declarations disagree, and this file does not pick one`);
    assert.ok(row.bytesPer >= d.minBytesPerIter,
      `${d.shape} counted ${row.bytesPer} B per iteration against the ${d.minBytesPerIter} B declared here. ` +
      `If the leak is fixed (${d.tracks}), delete this entry and add ${d.shape} to FREED_SHAPES; the zero claim then covers it.`);
  }
  // The guard against a check that measures nothing is the lists themselves: FREED_SHAPES.length shapes
  // held to zero, DECLARED_LEAKS.length held to their declared number, each built and run twice.
});

// The threshold test above allows 8 B per iteration at n=100000, which is a loose bar and covers
// only the native backend. This one is the "zero" claim: each freed shape runs at 1M and 4M
// iterations on the native AND the wasm backend, and the peak memory may not grow by more than
// 1 MiB between them (a leak of even 1 byte per iteration would add 3 MiB). Peak RSS is read the
// way tools/leak-check.mjs reads it. wasm runs under node, whose own baseline cancels in the subtraction.
//
// THE TWO SHAPES THAT ARE NOT IN THIS CLAIM WERE LISTED IN IT ONLY WHILE THEIR FIXTURES WERE VACUOUS.
// structstring passed a literal and stringarg concatenated two literals, so neither allocated and
// both showed zero growth at 1M against 4M - a green over nothing, which is the defect the fixtures
// were rewritten to remove. Now that they build from runtime values they leak, and that is a finding,
// not a regression: they are DECLARED LEAKS below, with the measured number and the todo that owns
// each, so this file still tracks them and the day each is fixed its row goes RED and says so. This
// change makes the zero claim true; it does not weaken it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const FREED_SHAPES = ['vecint', 'vecgrow', 'string', 'vecstring', 'closurevec', 'movevec', 'vecvec', 'veccallback', 'stringarg', 'stringarg-fnvalue'];
// The number in each entry is what tools/leak-check.mjs counted, at n=20000 on 0746e044, once the
// fixture built the shape at run time. minBytesPerIter is the bar this file holds the shape to: well
// under the counted number, because the peak-RSS measure below is a noisy witness and the counter is
// the verdict, and comfortably above zero, because a shape that stops leaking has to be noticed.
const DECLARED_LEAKS = [
  {
    shape: 'structstring',
    minBytesPerIter: 5,
    counted: '1.00 block / 10.00-11.00 B per iteration at n=20000 (tools/leak/shapes.mjs); 93,612 kB of peak RSS between 1M and 4M in CI run 49308483349',
    tracks: 'todo-01M96JYQFA97BAPF52DBDJRZB4',
    why: 'a struct holding a string built at run time: a string field matches no branch in ownedStructFieldFrees, so it is never freed',
  },
  {
    shape: 'stringarg-fnvalue-noborrow',
    minBytesPerIter: 2,
    counted: '1.00 block / 6.00-7.00 B per iteration at n=20000 (tools/leak/shapes.mjs)',
    tracks: 'todo-01M9HDAKN730R66FHEJ0TXE82N',
    why: 'the control for stringarg-fnvalue: the same call through a fn value whose type says nothing about borrowing, so absence means keeps and the block is still stranded',
  },

];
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
  const src = join(root, 'examples/leak/leakcheck.ruu');
  for (const be of ['llvm', 'wasm']) {
    const out = join(d, be);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${be}`, `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const [cmd, pre] = be === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    // native: peak RSS from the kernel, 1M against 4M, 1 MiB bar. wasm: the instance's own memory,
    // 4M against 16M so one-time warm-up cancels, exact bar.
    const [smallN, bigN, span] = be === 'wasm' ? ['4000000', '16000000', 12000000] : ['1000000', '4000000', 3000000];
    if (be === 'wasm') writeFileSync(join(out, 'mem.mjs'), MEM_HARNESS);
    for (const shape of FREED_SHAPES) {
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
    // THE DECLARED LEAKS, held to a MINIMUM instead of a maximum: each must still grow by at least the
    // bytes per iteration this file declares for it. When the defect behind one is fixed the growth
    // collapses toward zero and this goes red naming the todo - which is the notice a deleted row would
    // never give. It is the mirror of the loop above, on the same two backends and the same span.
    for (const d of DECLARED_LEAKS) {
      if (be === 'wasm') {
        const small = wasmMem(out, d.shape, smallN);
        const big = wasmMem(out, d.shape, bigN);
        assert.ok(small.bytes !== null, `wasm ${d.shape} at ${smallN}: the run did not finish: ${small.why}`);
        assert.ok(big.bytes !== null, `wasm ${d.shape} at ${bigN}: the run did not finish: ${big.why}`);
        const perIter = (big.bytes - small.bytes) / span;
        assert.ok(perIter >= d.minBytesPerIter,
          `wasm ${d.shape} grew ${perIter.toFixed(2)} B per iteration, under the ${d.minBytesPerIter} B this file declares for it (${d.why}; counted ${d.counted}). ` +
          `If the leak is fixed (${d.tracks}), move ${d.shape} to FREED_SHAPES and delete its entry from DECLARED_LEAKS.`);
      } else {
        const small = rss(cmd, [...pre, d.shape, smallN]);
        const big = rss(cmd, [...pre, d.shape, bigN]);
        const perIter = (big - small) * 1024 / span;
        assert.ok(perIter >= d.minBytesPerIter,
          `${be} ${d.shape} grew ${perIter.toFixed(2)} B per iteration, under the ${d.minBytesPerIter} B this file declares for it (${d.why}; counted ${d.counted}). ` +
          `If the leak is fixed (${d.tracks}), move ${d.shape} to FREED_SHAPES and delete its entry from DECLARED_LEAKS.`);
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

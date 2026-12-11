// The leak check runs a small loop at n and 2n on every backend and reports the memory the loop
// added, per iteration (tools/leak-check.mjs explains the method). This test pins the claim that
// matters for a release: on the native backend, the shapes docs/STABILITY.md says are freed leave
// nothing outstanding, and on wasm the instance's own memory does not grow.
//
// The native rows are the allocation count, not peak RSS. tools/leak/mtrack_live.c interposes the
// allocator and counts the blocks and bytes outstanding at exit, so a shape that frees what it
// allocates reads the same total at n and at 2n. These rows used to be read from
// tools/leak-check.mjs, which is peak-RSS by construction: a high-water mark cannot see a
// one-block-per-call leak (100,000 leaked blocks moved it 96 kB), and every per-iteration byte
// figure quoted from it was unmeasured in blocks. The tool still exists and still measures RSS; it
// is no longer the gate.
//
// The wasm rows are the instance's own exported memory, which is not RSS and not a peak: the heap
// the program asks for is what a leak grows, and it is a number V8's garbage collector cannot move.
// The two instruments are kept apart on purpose - a block count does not exist on wasm, and an
// instance-memory reading is not the native check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const SHAPES0 = ['vecint', 'vecgrow', 'string', 'vecstring', 'structstring', 'closurevec', 'movevec', 'stringarg', 'vecvec', 'veccallback'];
const SRC = join(root, 'examples/leak/leakcheck.ruu');

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = (dir) => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, args, so) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};
const buildNative = (dir) => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', SRC, '--backend=llvm', `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  return join(out, 'program');
};

test('freed allocation shapes leave nothing outstanding on the native backend', { skip: !zig, timeout: 600000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-native-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const so = shim(d);
  const bin = buildNative(d);
  for (const shape of SHAPES0) {
    // Six-digit arguments in both runs, so the parsed argument strings are the same size and the
    // byte totals are comparable as well as the block counts.
    const few = live(bin, [shape, '100000'], so);
    const many = live(bin, [shape, '200000'], so);
    // The program prints `done <shape> <n>` only after its loop, so a shape that never ran its loop
    // is red here rather than reading as a clean zero on both sides.
    assert.equal(few.out, `done ${shape} 100000\n`, `${shape}: the 100,000-iteration loop must actually run`);
    assert.equal(many.out, `done ${shape} 200000\n`, `${shape}: the 200,000-iteration loop must actually run`);
    console.log(`${shape}: blocks ${few.blocks} at 100000, ${many.blocks} at 200000 (${((many.blocks - few.blocks) / 100000).toFixed(3)} per iteration); bytes ${few.bytes} -> ${many.bytes}`);
    assert.equal(many.blocks, few.blocks, `${shape} left ${many.blocks} blocks outstanding at exit after 200,000 iterations, ${few.blocks} after 100,000`);
    assert.equal(many.bytes, few.bytes, `${shape} left ${many.bytes} B outstanding at exit after 200,000 iterations, ${few.bytes} B after 100,000`);
  }
  // Every shape must be zero now. The guard against a check that measures nothing is the shape
  // count itself: ten shapes, each built once and run twice at 100,000 and 200,000 iterations.
});

test('freed shapes leave nothing outstanding between 1M and 4M iterations on the native backend', { skip: !zig, timeout: 900000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-native-big-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const so = shim(d);
  const bin = buildNative(d);
  for (const shape of SHAPES0) {
    // Seven-digit arguments in both runs.
    const small = live(bin, [shape, '1000000'], so);
    const big = live(bin, [shape, '4000000'], so);
    assert.equal(small.out, `done ${shape} 1000000\n`, `${shape}: the 1,000,000-iteration loop must actually run`);
    assert.equal(big.out, `done ${shape} 4000000\n`, `${shape}: the 4,000,000-iteration loop must actually run`);
    console.log(`${shape}: blocks ${small.blocks} at 1000000, ${big.blocks} at 4000000 (${((big.blocks - small.blocks) / 3000000).toFixed(3)} per iteration); bytes ${small.bytes} -> ${big.bytes}`);
    assert.equal(big.blocks, small.blocks, `${shape}: ${big.blocks} blocks outstanding at exit after 4,000,000 iterations, ${small.blocks} after 1,000,000`);
    assert.equal(big.bytes, small.bytes, `${shape}: ${big.bytes} B outstanding at exit after 4,000,000 iterations, ${small.bytes} B after 1,000,000`);
  }
});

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

test('freed shapes show no growth between 4M and 16M iterations on wasm', { skip: !zig, timeout: 900000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-wasm-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const out = join(d, 'wasm');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', SRC, `--backend=wasm`, `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  writeFileSync(join(out, 'mem.mjs'), MEM_HARNESS);
  // 4M against 16M so one-time warm-up cancels, exact bar.
  const [smallN, bigN, span] = ['4000000', '16000000', 12000000];
  for (const shape of SHAPES0) {
    const small = wasmMem(out, shape, smallN);
    const big = wasmMem(out, shape, bigN);
    assert.ok(small.bytes !== null, `wasm ${shape} at ${smallN}: the run did not finish: ${small.why}`);
    assert.ok(big.bytes !== null, `wasm ${shape} at ${bigN}: the run did not finish: ${big.why}`);
    assert.ok(big.bytes <= small.bytes, `wasm ${shape}: the instance's memory grew ${big.bytes - small.bytes} bytes between ${smallN} and ${bigN} iterations (that is a leak of about ${((big.bytes - small.bytes) / span).toFixed(2)} B per iteration)`);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-strfree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, NODE_NO_WARNINGS: '1' };
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', env });
const ALIAS = 'tests/fixtures/string_free_alias.ruu';
const LOOP = 'tests/fixtures/string_free_loop.ruu';
const SCOPE = 'tests/fixtures/string_free_scope.ruu';
const LETLOOP = 'tests/fixtures/string_free_let_loop.ruu';
function build(file, backend, name) {
  const out = join(dir, name);
  const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr + b.stdout);
  return backend === 'wasm' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
}
// The fixture counts its own iterations, so a second count means a second build of the same source
// with one number changed. Both counts carry seven digits, which keeps any argument- or
// output-length difference out of the comparison.
const atCount = (file, n, name) => {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, readFileSync(file, 'utf8').replace('i < 3000000', `i < ${n}`));
  return src;
};
// What the fixture prints at n iterations, computed here so a counted run that never ran its loop is
// red instead of quiet: the loop sums the length of a string it builds per iteration.
const sumOf = (n, per) => { let t = 0; for (let i = 0; i < n; i += 1) t += per(i); return t; };
const LOOP_SUM = (n) => sumOf(n, (i) => (`item-${i}-` + `suffix-${i}` + `${i}`).length);
const LETLOOP_SUM = (n) => sumOf(n, (i) => (`item-${i}-suffix`).length);

// The native rows are the allocation count, not peak RSS: tools/leak/mtrack_live.c counts the
// blocks and bytes outstanding at exit. This file used to assert a peak under 120 MB (llvm loop) and
// under 60 MB (llvm let loop) at 3,000,000 iterations, which is a high-water mark and cannot see a
// one-block-per-iteration leak at all.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, so) => {
  const r = spawnSync(bin, [], { encoding: 'utf8', env: { ...env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

// The wasm rows are the instance's own exported memory, the same instrument leak_zero.test.js uses
// for wasm and for the same reason: the heap the program asks for is what a leak grows, and it is a
// number V8's garbage collector cannot move. It used to assert peak RSS under 300 MB, which is
// node's process, not the program's heap.
const MEM_HARNESS = `import { readFileSync, writeSync } from 'node:fs';
import { WASI } from 'node:wasi';
process.emitWarning = () => {};
const wasi = new WASI({ version: 'preview1', args: ['program'], env: {}, preopens: {}, returnOnExit: true });
const bytes = readFileSync(new URL('./program.wasm', import.meta.url));
let memory = null;
const imports = { ...wasi.wasiImport };
imports.fd_write = (fd, iovs, count, written) => {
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
try { code = wasi.start(instance); } catch (e) { process.stdout.write('WASMMEM=-1 code=threw ' + String(e && e.message).slice(0, 120) + '\\n'); process.exit(0); }
process.stdout.write('WASMMEM=' + memory.buffer.byteLength + ' code=' + code + '\\n');
`;
const wasmMem = (out) => {
  const r = spawnSync(process.execPath, [join(out, 'mem.mjs')], { encoding: 'utf8', timeout: 300000 });
  const m = /WASMMEM=(\d+) code=(\d+)/.exec(r.stdout || '');
  const printed = (r.stdout || '').replace(/WASMMEM=.*\n/, '');
  if (!m || m[1] === '-1' || m[2] !== '0') return { bytes: null, printed, why: (r.stdout || '') + (r.stderr || '') };
  return { bytes: Number(m[1]), printed, why: '' };
};

// A temporary string that something keeps (Vec element, struct field, closure capture, returned
// value, a local used later) must survive: same output as `ruu run` on both native backends.
for (const backend of ['llvm', 'wasm']) {
  test(`${backend}: strings kept by a Vec, a struct, a closure, a return or a later use are never freed`, opts, () => {
    const want = ruu('run', ALIAS);
    assert.equal(want.status, 0, want.stderr);
    const [cmd, args] = build(ALIAS, backend, `alias-${backend}`);
    const r = spawnSync(cmd, args, { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want.stdout);
    assert.equal(r.stderr, want.stderr);
  });
}
// 3M iterations of unique temporary strings used to hold about 800 MB (llvm) and 900 MB (wasm).
test('llvm: a loop of unique temporary strings leaves nothing outstanding', { ...opts }, (t) => {
  const so = shim();
  const few = live(build(atCount(LOOP, 3000000, 'loop3m'), 'llvm', 'loop3m-llvm')[0], so);
  const many = live(build(atCount(LOOP, 6000000, 'loop6m'), 'llvm', 'loop6m-llvm')[0], so);
  assert.equal(few.out, `${LOOP_SUM(3000000)}\n`, 'the 3,000,000-iteration loop must actually run');
  assert.equal(many.out, `${LOOP_SUM(6000000)}\n`, 'the 6,000,000-iteration loop must actually run');
  console.log(`blocks: ${few.blocks} at 3000000, ${many.blocks} at 6000000 (${((many.blocks - few.blocks) / 3000000).toFixed(3)} per iteration); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `6,000,000 temporary strings left ${many.blocks} blocks outstanding at exit, 3,000,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `6,000,000 temporary strings left ${many.bytes} B outstanding at exit, 3,000,000 left ${few.bytes} B`);
});
test('wasm: a loop of unique temporary strings does not grow the instance memory', { ...opts }, (t) => {
  const fewOut = join(dir, 'loop3m-wasm');
  const manyOut = join(dir, 'loop6m-wasm');
  for (const [src, out] of [[atCount(LOOP, 3000000, 'loop3m'), fewOut], [atCount(LOOP, 6000000, 'loop6m'), manyOut]]) {
    build(src, 'wasm', out.slice(dir.length + 1));
    writeFileSync(join(out, 'mem.mjs'), MEM_HARNESS);
  }
  const few = wasmMem(fewOut);
  const many = wasmMem(manyOut);
  assert.ok(few.bytes !== null, `the 3,000,000-iteration run did not finish: ${few.why}`);
  assert.ok(many.bytes !== null, `the 6,000,000-iteration run did not finish: ${many.why}`);
  assert.equal(few.printed, `${LOOP_SUM(3000000)}\n`, 'the 3,000,000-iteration loop must actually run');
  assert.equal(many.printed, `${LOOP_SUM(6000000)}\n`, 'the 6,000,000-iteration loop must actually run');
  console.log(`wasm instance memory: ${few.bytes} B at 3000000, ${many.bytes} B at 6000000`);
  assert.equal(many.bytes, few.bytes, `the instance's memory grew ${many.bytes - few.bytes} bytes between 3,000,000 and 6,000,000 temporary strings (about ${((many.bytes - few.bytes) / 3000000).toFixed(2)} B per iteration)`);
});
// A `let` of a fresh string is freed at its block end only when the block merely reads it.
for (const backend of ['llvm', 'wasm']) {
  test(`${backend}: a let string kept by a Vec, struct, closure, alias, call or early exit is not freed at block end`, opts, () => {
    const want = ruu('run', SCOPE);
    assert.equal(want.status, 0, want.stderr);
    const [cmd, args] = build(SCOPE, backend, `scope-${backend}`);
    const r = spawnSync(cmd, args, { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want.stdout);
    assert.equal(r.stderr, want.stderr);
  });
}
test('llvm: a loop that lets a fresh string and only reads it leaves nothing outstanding', { ...opts }, (t) => {
  const so = shim();
  const few = live(build(atCount(LETLOOP, 3000000, 'letloop3m'), 'llvm', 'letloop3m-llvm')[0], so);
  const many = live(build(atCount(LETLOOP, 6000000, 'letloop6m'), 'llvm', 'letloop6m-llvm')[0], so);
  assert.equal(few.out, `${LETLOOP_SUM(3000000)}\n`, 'the 3,000,000-iteration loop must actually run');
  assert.equal(many.out, `${LETLOOP_SUM(6000000)}\n`, 'the 6,000,000-iteration loop must actually run');
  console.log(`blocks: ${few.blocks} at 3000000, ${many.blocks} at 6000000 (${((many.blocks - few.blocks) / 3000000).toFixed(3)} per iteration); bytes: ${few.bytes} -> ${many.bytes}`);
  assert.equal(many.blocks, few.blocks, `6,000,000 let strings left ${many.blocks} blocks outstanding at exit, 3,000,000 left ${few.blocks}`);
  assert.equal(many.bytes, few.bytes, `6,000,000 let strings left ${many.bytes} B outstanding at exit, 3,000,000 left ${few.bytes} B`);
});

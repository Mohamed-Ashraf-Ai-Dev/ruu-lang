// A Vec<S> of scalar-only structs that is filled by struct literals owns every element block, so
// dropping it must free them. The cost was 8 element blocks an iteration (256 B for a 16 B
// payload, 384 B for a 32 B one - glibc chunks of 32 and 48, read with malloc_usable_size).
//
// Two checks, because a fix that frees everything also makes the retention number go flat:
//  1. retention: the Vec filled with literals must leave nothing outstanding, counted in blocks and
//     bytes at exit by tools/leak/mtrack_live.c at 200,000 and at 400,000 iterations, against a
//     Vec<int64> control. This used to compare peak RSS against the control under a 1024 kB bound;
//     a peak is a high-water mark, and 8 leaked blocks an iteration is 8 blocks a peak cannot count.
//  2. ownership: a Vec that is handed a pushed VARIABLE (a parameter, or a local struct) must not
//     get the element free. The IR is checked rather than the run, because a wrong free of a
//     block someone else still holds does not reliably crash - glibc can absorb it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-vecelem-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const CHURN = (decl, push) => `struct P { a: int64, b: int64 }
fn churn(n: int64) -> int64 {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
    var v: Vec<${decl}> = Vec::new();
    var k: int64 = 0;
    while k < 8 { v.push(${push}); k += 1; }
    acc = acc + (v.len() as int64);
    i += 1;
  }
  return acc;
}`;

// The iteration count comes from the command line, so one binary can be counted at two of them.
const LOOP = (decl, push) => CHURN(decl, push) + `
fn main() {
  let args = os::args();
  var n: int64 = 200000;
  match string::parse_int(args[0]) { Ok(v) => { n = v; } Err(e) => {} }
  print("acc " + to_string(churn(n)));
}`;

// The wasm page test runs the module with no arguments, as it always has: an argument string of its
// own is one more allocation and grows the module by a page, which would read as a leak.
const LOOP_FIXED = (decl, push, n) => CHURN(decl, push) + `
fn main() { print("acc " + to_string(churn(${n}))); }`;

const BORROW = `struct P { a: int64, b: int64 }
fn hold(p: P) -> int64 {
  var v: Vec<P> = Vec::new();
  v.push(p);
  return v.len() as int64;
}
fn hold_lit(n: int64) -> int64 {
  var v: Vec<P> = Vec::new();
  let q = P { a: n, b: n };
  v.push(q);
  return (v.len() as int64) + q.a;
}
fn main() {
  let p = P { a: 7, b: 9 };
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 1000 { acc = acc + hold(p) + hold_lit(i); i += 1; }
  print("acc " + to_string(acc) + " p " + to_string(p.a) + " " + to_string(p.b));
}`;

// Blocks outstanding at exit, from tools/leak/mtrack_live.c.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const live = (bin, arg, so) => {
  const r = spawnSync(bin, [arg], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};
const elemFreeCalls = (out) => (readFileSync(join(out, 'program.ll'), 'utf8').match(/call void @ruu_rt_vec_free_elems/g) ?? []).length;

test('llvm: a Vec of scalar structs filled by literals frees its element blocks', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const control = build(LOOP('int64', 'k'), 'scalar');
  const full = build(LOOP('P', 'P { a: k, b: k }'), 'full');
  const so = shim();
  // 200,000 iterations x 8 blocks x 32 B is about 50 MB, and it is 8 blocks an iteration whether the
  // loop runs twice as long or not. Six-digit arguments in both runs, so the byte totals are
  // comparable as well as the block counts.
  for (const [n, want] of [['200000', 'acc 1600000\n'], ['400000', 'acc 3200000\n']]) {
    const c = live(join(control, 'program'), n, so);
    const f = live(join(full, 'program'), n, so);
    assert.equal(c.out, want, `the Vec<int64> control must actually run at ${n}`);
    assert.equal(f.out, want, `the Vec<P> loop must actually run at ${n}`);
    console.log(`${n}: blocks ${c.blocks} (Vec<int64> control) vs ${f.blocks} (Vec<P>); bytes ${c.bytes} vs ${f.bytes}`);
    assert.equal(f.blocks, c.blocks, `at ${n} iterations the literal-filled Vec<P> left ${f.blocks} blocks outstanding, the Vec<int64> control ${c.blocks}`);
    assert.equal(f.bytes, c.bytes, `at ${n} iterations the literal-filled Vec<P> left ${f.bytes} B outstanding, the Vec<int64> control ${c.bytes} B`);
  }
});

test('llvm: a pushed variable is never given the element free', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = build(BORROW, 'borrow');
  assert.equal(elemFreeCalls(out), 0, 'a Vec that was pushed a variable must not free its elements');
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'acc 501500 p 7 9');
  // The positive case emits the free, so the check above is not vacuous.
  assert.ok(elemFreeCalls(build(LOOP('P', 'P { a: k, b: k }'), 'full2')) > 0, 'a literal-only Vec should get the element free');
});

// wasm32 has 4-byte pointers in 8-byte Vec slots. The first version of the runtime helper indexed
// the buffer as a char**, which walks a 4-byte stride there: it passed at 1,000 iterations and
// crashed node at 200,000. So the check runs the real module: no memory growth, clean exit.
const WASM_RUN = `import { readFileSync, writeSync } from 'node:fs';
// Known environment fact: node's stock WASI fd_write segfaults (exit 139) once memory has grown
// past its starting pages. Measured on a leaking program at 120,000 to 250,000 x 8 pushes, and
// not at 2,000,000. It is node's bug in a path Ruu does not ship - the generated program.mjs
// overrides fd_write itself and survived the whole sweep - so this runner does the same, and a
// red here means the module grew, not that node crashed on us.
const { WASI } = await import('node:wasi');
const wasi = new WASI({ version: 'preview1', args: ['program'], env: {}, preopens: {}, returnOnExit: true });
let memory;
const imports = { ...wasi.wasiImport };
imports.fd_write = (fd, iovs, count, written) => {
  const view = new DataView(memory.buffer);
  let total = 0;
  for (let i = 0; i < count; i++) {
    const ptr = view.getUint32(iovs + i * 8, true), len = view.getUint32(iovs + i * 8 + 4, true);
    writeSync(fd, new Uint8Array(memory.buffer, ptr, len));
    total += len;
  }
  new DataView(memory.buffer).setUint32(written, total, true);
  return 0;
};
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2] + '/program.wasm'), { wasi_snapshot_preview1: imports });
memory = instance.exports.memory;
const code = wasi.start(instance);
console.log('pages=' + memory.buffer.byteLength / 65536 + ' exit=' + code);`;

test('wasm: the element free walks 8-byte slots and the module does not grow', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const file = join(dir, 'wasm_full.ruu');
  writeFileSync(file, LOOP_FIXED('P', 'P { a: k, b: k }', 200000));
  const out = join(dir, 'wasm_full');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=wasm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const runner = join(dir, 'run_wasm.mjs');
  writeFileSync(runner, WASM_RUN);
  const r = spawnSync(process.execPath, ['--no-warnings', runner, out], { encoding: 'utf8' });
  assert.equal(r.status, 0, `wasm run died with ${r.status ?? r.signal}`);
  assert.match(r.stdout, /pages=513 exit=0/, '200,000 x 8 pushed elements must not grow the 513-page module');
});

// A Vec<S> of scalar-only structs that is filled by struct literals owns every element block, so
// dropping it must free them. The cost was 8 element blocks an iteration (256 B for a 16 B
// payload, 384 B for a 32 B one - glibc chunks of 32 and 48, read with malloc_usable_size).
//
// Two checks, because a fix that frees everything also makes the retention number go flat:
//  1. retention: the Vec filled with literals must stay within 1 MB of a Vec<int64> control;
//  2. ownership: a Vec that is handed a pushed VARIABLE (a parameter, or a local struct) must not
//     get the element free. The IR is checked rather than the run, because a wrong free of a
//     block someone else still holds does not reliably crash - glibc can absorb it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-vecelem-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const LOOP = (decl, push) => `struct P { a: int64, b: int64 }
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
}
fn main() { print("acc " + to_string(churn(200000))); }`;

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

const peakRssKb = (bin) => new Promise((resolve, reject) => {
  const p = spawn(bin, [], { stdio: 'ignore' });
  let peak = 0;
  const tick = setInterval(() => {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8'));
      if (m) peak = Math.max(peak, Number(m[1]));
    } catch { /* gone */ }
  }, 2);
  p.on('error', (e) => { clearInterval(tick); reject(e); });
  p.on('exit', (code) => { clearInterval(tick); resolve({ code, peak }); });
});

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};
const elemFreeCalls = (out) => (readFileSync(join(out, 'program.ll'), 'utf8').match(/call void @ruu_rt_vec_free_elems/g) ?? []).length;

test('llvm: a Vec of scalar structs filled by literals frees its element blocks', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const control = build(LOOP('int64', 'k'), 'scalar');
  const full = build(LOOP('P', 'P { a: k, b: k }'), 'full');
  const c = await peakRssKb(join(control, 'program'));
  const f = await peakRssKb(join(full, 'program'));
  assert.equal(c.code, 0); assert.equal(f.code, 0);
  // 200,000 iterations x 8 blocks x 32 B is about 50 MB; the bound is far under that.
  assert.ok(f.peak - c.peak < 1024, `200,000 x 8 pushed Vec<P> elements retained ${f.peak - c.peak} kB over the Vec<int64> control`);
});

// THE BOUNDARY MOVED ON THE LOCAL PATH, AND THIS IS THE EVIDENCE THAT MOVED IT (2 Jan 2027).
// This test used to pin one rule for two shapes: a pushed PARAMETER, whose block belongs to the
// caller, and a pushed LOCAL this block owns. The compiler separates them for us, which is why the
// rule is now split. A push of a local bound to a literal either COPIES it - its fields own nothing,
// so the copy AND its nested blocks are fresh - or MOVES it, refused with E0700 on any later read
// ("'b.tag' was moved and cannot be used here"), so the element is the Vec's block either way and the
// element free is the Vec's to make. A PARAM push is the shape with the exit-134 abort behind it and
// it is the shape still refused. Measured before the split: with the local push admitted, the param
// program still emits no element free and runs clean, and the local program emits one and runs clean
// under MALLOC_CHECK_=3 with MALLOC_PERTURB_=165 and under tools/leak's page-protection shim.
const PARAM_PUSH = `struct P { a: int64, b: int64 }
fn hold(p: P) -> int64 {
  var v: Vec<P> = Vec::new();
  v.push(p);
  return v.len() as int64;
}
fn main() { var acc: int64 = 0; var i: int64 = 0; while i < 1000 { acc = acc + hold(P { a: i, b: i }); i += 1; } print("acc " + to_string(acc)); }`;

const LOCAL_PUSH = `struct P { a: int64, b: int64 }
fn hold(n: int64) -> int64 {
  var v: Vec<P> = Vec::new();
  let q = P { a: n, b: n };
  v.push(q);
  return (v.len() as int64) + q.a;
}
fn main() { var acc: int64 = 0; var i: int64 = 0; while i < 1000 { acc = acc + hold(i); i += 1; } print("acc " + to_string(acc)); }`;

test('llvm: a pushed PARAMETER is never given the element free', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = build(PARAM_PUSH, 'param-push');
  assert.equal(elemFreeCalls(out), 0, "a parameter's block belongs to the caller, so the callee must not free it");
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'acc 1000');
});

test('llvm: a pushed LOCAL this block owns is given the element free, and runs clean', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const out = build(LOCAL_PUSH, 'local-push');
  assert.ok(elemFreeCalls(out) > 0, 'the element block of a pushed local is the Vec\'s, so the free must be emitted');
  const plain = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout.trim(), 'acc 500500');
  // The run that would catch a wrong free: glibc fills freed bytes and aborts on a bad one.
  const checked = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(checked.status, 0, `a free of a block the source still holds must not abort: ${checked.stderr}`);
  assert.equal(checked.stdout.trim(), 'acc 500500');
  // And the combined program still refuses the param half and still runs.
  const borrow = build(BORROW, 'borrow');
  const rb = spawnSync(join(borrow, 'program'), [], { encoding: 'utf8' });
  assert.equal(rb.status, 0, rb.stderr);
  assert.equal(rb.stdout.trim(), 'acc 501500 p 7 9');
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
  writeFileSync(file, LOOP('P', 'P { a: k, b: k }'));
  const out = join(dir, 'wasm_full');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=wasm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const runner = join(dir, 'run_wasm.mjs');
  writeFileSync(runner, WASM_RUN);
  const r = spawnSync(process.execPath, ['--no-warnings', runner, out], { encoding: 'utf8' });
  assert.equal(r.status, 0, `wasm run died with ${r.status ?? r.signal}`);
  assert.match(r.stdout, /pages=513 exit=0/, '200,000 x 8 pushed elements must not grow the 513-page module');
});

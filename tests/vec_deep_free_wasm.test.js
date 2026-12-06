// ruu_rt_vec_free_deep frees every inner block of a Vec<Vec<int64>>. It used to index the outer
// buffer as a char**. A Vec slot is 8 bytes, but a pointer is 4 on wasm32, so that walks a
// 4-byte stride: it reads each inner pointer and then the zero word after it, frees only every
// second inner block, and leaks the rest. It does nothing visible at small counts, and leak_zero's
// vecvec shape has too few inner Vecs to expose it.
//
// This test builds the shape with 8 inner Vecs, runs it 200,000 times on the real wasm module and
// requires the module not to grow from its 513 starting pages. With the old indexing restored in
// ruu_rt_vec_free_deep the module grows (or node dies); with the memcpy read at stride 8 it does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-deepwasm-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const INNER = 8;
const lets = Array.from({ length: INNER }, (_, i) => `    var a${i}: Vec<int64> = Vec::new();\n    a${i}.push(${i});`).join('\n');
const pushes = Array.from({ length: INNER }, (_, i) => `    outer.push(a${i});`).join('\n');
const SRC = `fn churn(n: int64) -> int64 {
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < n {
${lets}
    var outer: Vec<Vec<int64>> = Vec::new();
${pushes}
    acc = acc + (outer.len() as int64);
    i += 1;
  }
  return acc;
}
fn main() { print("acc " + to_string(churn(200000))); }`;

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

test('wasm: a Vec<Vec<int64>> with 8 inner Vecs frees all of them', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const file = join(dir, 'vecvec8.ruu');
  writeFileSync(file, SRC);
  const out = join(dir, 'vecvec8');
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=wasm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const runner = join(dir, 'run_wasm.mjs');
  writeFileSync(runner, WASM_RUN);
  const r = spawnSync(process.execPath, ['--no-warnings', runner, out], { encoding: 'utf8' });
  assert.equal(r.status, 0, `wasm run died with ${r.status ?? r.signal}`);
  assert.match(r.stdout, /pages=513 exit=0/, '200,000 x 8 inner Vecs must not grow the 513-page module');
});

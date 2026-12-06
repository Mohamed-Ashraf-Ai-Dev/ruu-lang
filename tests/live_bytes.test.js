// The live-bytes instrument. The runtime counts the bytes a program holds right now (allocated minus
// freed) and exports the count as `ruu_rt_heap_live()`; `ruu_rt_heap_taken()` is the bytes ever
// carved from the heap, which is a different question. Peak RSS cannot answer "does this leak": a
// freed block stays on the allocator's free list and the process keeps its slack, so a program that
// frees everything still shows a rising footprint. This counter goes back down.
//
// tests/live_bytes.ruu holds N strings and prints the count. This test builds it for wasm, runs it,
// and reads the counter out of the module after the program exits, so the numbers here are the
// program's own retained bytes and nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { WASI } from 'node:wasi';
import { spawnSync } from 'node:child_process';
import { ROOT, RUU, HAVE_ZIG, tmp, clean } from './_fourway.js';

const dir = tmp();
test.after(() => clean(dir));
const PROBE = join(ROOT, 'tests', 'live_bytes.ruu');

// Build the probe for wasm once and run it with N strings; give back the live and taken counters as
// the module reports them after the program has exited.
function probe(n) {
  const out = join(dir, `live-${n}`);
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=wasm', '--cap=args', `--out=${out}`, PROBE], { encoding: 'utf8', cwd: ROOT });
  assert.equal(b.status, 0, b.stderr);
  const wasi = new WASI({ version: 'preview1', args: ['program', String(n)], env: {} });
  const mod = new WebAssembly.Module(readFileSync(join(out, 'program.wasm')));
  const inst = new WebAssembly.Instance(mod, wasi.getImportObject());
  wasi.start(inst);
  assert.equal(typeof inst.exports.ruu_rt_heap_live, 'function', 'the wasm module must export ruu_rt_heap_live');
  return { live: inst.exports.ruu_rt_heap_live(), taken: inst.exports.ruu_rt_heap_taken() };
}

test('live bytes track what the program holds, 16 bytes a string', { skip: !HAVE_ZIG && 'RUU_ZIG is not set' }, () => {
  const base = probe(0);
  const k1 = probe(1000);
  const k2 = probe(2000);
  const k4 = probe(4000);
  console.log(`live bytes held at exit: 0 strings ${base.live}, 1000 ${k1.live}, 2000 ${k2.live}, 4000 ${k4.live}`);
  console.log(`carved (taken) at exit: 0 strings ${base.taken}, 1000 ${k1.taken}, 2000 ${k2.taken}, 4000 ${k4.taken}`);

  // The baseline is the program's own working set, and it must be small: a counter that reported
  // the whole heap would be no better than RSS.
  assert.ok(base.live < 1024, `an empty program holds ${base.live} live bytes, expected under 1024`);

  // A string of "x" plus up to four digits is 2 to 5 bytes; the smallest size class is 16. The
  // point of asserting the exact step is that it is the size class and not an accident of growth.
  for (const [n, p] of [[1000, k1], [2000, k2], [4000, k4]]) {
    assert.equal(p.live - base.live, 16 * n, `${n} strings hold ${p.live - base.live} bytes over baseline, expected ${16 * n}`);
  }

  // Live is a fraction of carved, which is why the carved number cannot stand in for it: at 4,000
  // strings the program had taken about three times what it holds.
  assert.ok(k4.taken > k4.live * 2, `taken ${k4.taken} should exceed live ${k4.live} by more than 2x`);
});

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
  // The export is i64, which comes back as a BigInt; the assertions below are in plain numbers.
  return { live: Number(inst.exports.ruu_rt_heap_live()), taken: Number(inst.exports.ruu_rt_heap_taken()) };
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

// The gate and the collection probe in the language. tests/live_bytes_gate.ruu reads live bytes,
// does work that frees everything it allocates, and reads again; tests/live_bytes_collections.ruu
// does that twice, once through a Vec of 1,000 strings and once through 1,000 temporaries.
//
// Both carry recorded defects today. The wasm numbers are asserted as they are, with the reason
// written beside them, so the day a defect is fixed this file goes red and someone reads the
// comment instead of a test quietly passing on a number nobody meant to keep. A backend whose host
// owns the bytes answers -1 and is skipped with that reason: a pass on -1 == -1 would be a lie
// about a leak nobody measured.
function runProbe(name) {
  const out = join(dir, `probe-${name.replace(/\W/g, '')}`);
  const b = spawnSync(process.execPath, [RUU, 'build', '--backend=wasm', `--out=${out}`, join(ROOT, 'tests', name)], { encoding: 'utf8', cwd: ROOT });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('live_bytes_gate.ruu: the reading returns to where it started', { skip: !HAVE_ZIG && 'RUU_ZIG is not set' }, (t) => {
  const out = runProbe('live_bytes_gate.ruu');
  const m = out.match(/held (\d+) start (-?\d+) end (-?\d+)/);
  assert.ok(m, out);
  const held = Number(m[1]), start = Number(m[2]), end = Number(m[3]);
  console.log(`gate on wasm: held ${held} start ${start} end ${end}`);
  if (start < 0 || end < 0) {
    t.skip('this backend has no allocator to count, so the leak is unmeasured here');
    return;
  }
  assert.equal(start, 0, `baseline should be 0, was ${start}`);
  // 1,000 strings built inside a function that has returned before this read, so the two readings
  // should be equal. They are not, and 16,000 is 16 a string - the collection's elements, which
  // tests/live_bytes_collections.ruu separates from the temporaries.
  assert.equal(end - start, 16000, `recorded defect: 1,000 strings held after their Vec went out of scope; expected 0, recorded ${end - start}`);
});

test('live_bytes_collections.ruu: temporaries are freed, a dropped Vec\'s elements are not', { skip: !HAVE_ZIG && 'RUU_ZIG is not set' }, (t) => {
  const out = runProbe('live_bytes_collections.ruu');
  const m = out.match(/reads (-?\d+) (-?\d+) (-?\d+) (-?\d+)/);
  assert.ok(m, out);
  if (Number(m[1]) < 0) {
    t.skip('this backend has no allocator to count, so the leak is unmeasured here');
    return;
  }
  console.log(`collections on wasm: reads ${m.slice(1).join(' ')}`);
  assert.match(out, /^PASS temporary strings leave nothing behind/m, out);
  assert.match(out, /^FAIL a dropped collection frees its elements baseline 0 .* 16000/m, out);
  assert.match(out, /^FAILS 1$/m, out);
});

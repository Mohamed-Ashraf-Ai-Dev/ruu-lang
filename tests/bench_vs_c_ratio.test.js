import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Pins the number a person was told: "Ruu costs 10.4x the same arithmetic that C
// does in a tight loop". Until 18 Dec that figure had no artifact in this tree,
// so nothing would have gone red if it stopped being true. bench/vs_c.mjs is
// that artifact; this test is the guard on it.
//
// MEASURED 18 Dec 04:47 on this host (Linux x86_64, node v22.23.5, gcc -O2, zig
// 0.17.1 as the llvm backend's C toolchain), 20,000,000 iterations, min of 3:
//   arith_int   c 67.7 ms  ruu-llvm 54.9 ms  ratio 0.81x   ruu-js 503 ms  ratio 7.43x
//   arith_float c 30.2 ms  ruu-llvm 55.7 ms  ratio 1.84x   ruu-js 255 ms  ratio 8.44x
// The interpreter, for the same two kernels: 6034 ms and 7361 ms, 89x and 244x C.
// So 10.4x is not the native backend; it is the order of the js backend on a
// tight loop. The bands below pin that distinction: the native backend may not
// drift into "10x slower than C" territory without this test going red.
//
// The bands are deliberately wide. This is a wall-clock ratio on shared CI
// hardware, so it catches an order-of-magnitude change in codegen, not a
// percentage. --quick keeps it to about five seconds.
const ROOT = process.cwd();
const BANDS = {
  arith_int: { llvm_max: 3.0, llvm_min: 0.3, js_max: 25, js_min: 2 },
  arith_float: { llvm_max: 4.0, llvm_min: 0.5, js_max: 30, js_min: 2 },
};

test('bench/vs_c.mjs: same work, same checksum, and the ratio it prints is the ratio it pins', { timeout: 300000 }, () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'bench', 'vs_c.mjs'), '--quick', '--reps=3'], {
    encoding: 'utf8',
    cwd: ROOT,
    timeout: 280000,
    env: process.env,
  });
  if (r.status !== 0) {
    console.error(r.stdout);
    console.error(r.stderr);
  }
  assert.equal(r.status, 0, `bench/vs_c.mjs --quick failed:\n${r.stderr}\n${r.stdout}`);
  // The output must state the work and the inputs, not only the ratio.
  assert.match(r.stdout, /iterations\)/, 'the table states the iteration count');
  assert.match(r.stdout, /work: integer: two independent Park-Miller LCG chains/, 'the table states what is timed (integer)');
  assert.match(r.stdout, /work: float64: multiply, add, compare, subtract, accumulate/, 'the table states what is timed (float)');
  assert.match(r.stdout, /C baseline: gcc -O2/, 'the table states the C compiler and flags');
  assert.match(r.stdout, /Ruu native: ruu build --backend=llvm/, 'the table states how the Ruu side was built');
  assert.match(r.stdout, /checksum \d+ agrees on every implementation/, 'checksums are cross-checked and reported');

  const rec = JSON.parse(readFileSync(join(ROOT, 'bench', 'results', 'vs_c.json'), 'utf8'));
  assert.ok(rec.rows.length >= 2, 'both kernels recorded');
  for (const row of rec.rows) {
    const band = BANDS[row.kernel];
    assert.ok(band, `no band declared for ${row.kernel}`);
    assert.ok(row.iterations > 0, `${row.kernel}: iteration count recorded`);
    assert.ok(row.c_ms > 0 && row.ruu_llvm_ms > 0, `${row.kernel}: c and llvm times recorded`);
    assert.ok(row.ratio_llvm_vs_c > 0, `${row.kernel}: llvm/c ratio recorded`);
    assert.ok(
      row.ratio_llvm_vs_c < band.llvm_max,
      `${row.kernel}: Ruu native is ${row.ratio_llvm_vs_c.toFixed(2)}x C, above the pinned ${band.llvm_max}x - ` +
        `the backend is no longer at parity with C on a tight loop, and the 10.4x figure would be back`,
    );
    assert.ok(
      row.ratio_llvm_vs_c > band.llvm_min,
      `${row.kernel}: Ruu native is ${row.ratio_llvm_vs_c.toFixed(2)}x C, below the pinned ${band.llvm_min}x - ` +
        `implausibly fast; check the C baseline is doing the work and the loop was not optimised away`,
    );
    assert.ok(row.ruu_js_ms > 0 && row.ratio_js_vs_c > 0, `${row.kernel}: js column recorded`);
    assert.ok(
      row.ratio_js_vs_c < band.js_max,
      `${row.kernel}: Ruu js is ${row.ratio_js_vs_c.toFixed(2)}x C, above the pinned ${band.js_max}x`,
    );
    assert.ok(
      row.ratio_js_vs_c > band.js_min,
      `${row.kernel}: Ruu js is ${row.ratio_js_vs_c.toFixed(2)}x C, below the pinned ${band.js_min}x - check the js artifact ran the work`,
    );
  }
  console.log(
    rec.rows
      .map((r) => `${r.kernel}: ${r.iterations} iters, llvm/c ${r.ratio_llvm_vs_c.toFixed(2)}x, js/c ${r.ratio_js_vs_c.toFixed(2)}x`)
      .join('\n'),
  );
});

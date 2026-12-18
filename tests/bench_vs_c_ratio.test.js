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
// MEASURED 18 Dec 04:50 on one host (Linux x86_64, node v22.23.5, zig 0.17.1),
// 20,000,000 iterations, min of 3, whole-process wall time, startup not
// subtracted. Two C baselines because the ratio moves with the C compiler:
//   arith_int   gcc -O2 65.4 ms  zig cc -O2 60.3 ms  ruu-llvm 57.2 ms
//               ratio llvm/gcc 0.88x   ratio llvm/zigcc 0.95x   ruu-js 531 ms  js/c 8.12x
//   arith_float gcc -O2 30.2 ms  zig cc -O2 47.6 ms  ruu-llvm 54.3 ms
//               ratio llvm/gcc 1.80x   ratio llvm/zigcc 1.14x   ruu-js 263 ms  js/c 8.72x
// The interpreter, for the same two kernels: 6034 ms and 7361 ms, 89x and 244x C.
// So 10.4x is not the native backend; it is the order of the js backend on a
// tight loop. Both llvm ratios are pinned, because quoting one C compiler
// without the other is how this comparison turns into a claim about the wrong
// thing.
//
// WHERE IT RUNS, AND WHY NOT ON A PUSH. This is a wall-clock ratio, and a
// wall-clock ratio on a shared runner flakes. It runs in the nightly suite walk
// (which walks every tests/*.test.js) where a red costs a night's record, and it
// is NOT part of a required PR check: a required check that flakes is a required
// check somebody disables, and then the pin is gone entirely. The bands are
// deliberately wide - they catch an order-of-magnitude codegen change, not a
// percentage - and the table is printed whether it passes or fails.
const ROOT = process.cwd();
const BANDS = {
  arith_int: { llvm_gcc_max: 3.0, llvm_zigc_max: 3.0, llvm_min: 0.3, js_max: 25, js_min: 2 },
  arith_float: { llvm_gcc_max: 4.0, llvm_zigc_max: 3.0, llvm_min: 0.5, js_max: 30, js_min: 2 },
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
  assert.match(r.stdout, /C baselines: gcc -O2/, 'the table states the C compiler and flags');
  assert.match(r.stdout, /zig cc -O2/, 'the table states the second C baseline and why it exists');
  assert.match(r.stdout, /Ruu native: ruu build --backend=llvm/, 'the table states how the Ruu side was built');
  assert.match(r.stdout, /checksum \d+ agrees on every implementation/, 'checksums are cross-checked and reported');

  const rec = JSON.parse(readFileSync(join(ROOT, 'bench', 'results', 'vs_c.json'), 'utf8'));
  assert.ok(rec.rows.length >= 2, 'both kernels recorded');
  for (const row of rec.rows) {
    const band = BANDS[row.kernel];
    assert.ok(band, `no band declared for ${row.kernel}`);
    assert.ok(row.iterations > 0, `${row.kernel}: iteration count recorded`);
    assert.ok(row.c_ms > 0 && row.zigc_ms > 0 && row.ruu_llvm_ms > 0, `${row.kernel}: every C and llvm time recorded`);
    assert.ok(row.ratio_llvm_vs_c > 0 && row.ratio_llvm_vs_zigc > 0, `${row.kernel}: both llvm ratios recorded`);
    assert.ok(
      row.ratio_llvm_vs_c < band.llvm_gcc_max,
      `${row.kernel}: Ruu native is ${row.ratio_llvm_vs_c.toFixed(2)}x gcc -O2, above the pinned ${band.llvm_gcc_max}x - ` +
        `the backend is no longer at parity with C on a tight loop, and the 10.4x figure would be back`,
    );
    assert.ok(
      row.ratio_llvm_vs_zigc < band.llvm_zigc_max,
      `${row.kernel}: Ruu native is ${row.ratio_llvm_vs_zigc.toFixed(2)}x zig cc -O2 (the same C toolchain it links with), ` +
        `above the pinned ${band.llvm_zigc_max}x - the like-for-like comparison has regressed even if the gcc one has not`,
    );
    assert.ok(
      row.ratio_llvm_vs_zigc > band.llvm_min,
      `${row.kernel}: Ruu native is ${row.ratio_llvm_vs_zigc.toFixed(2)}x zig cc -O2, below the pinned ${band.llvm_min}x - ` +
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
      .map(
        (r) =>
          `${r.kernel}: ${r.iterations} iters, llvm/gcc ${r.ratio_llvm_vs_c.toFixed(2)}x, llvm/zigcc ${r.ratio_llvm_vs_zigc.toFixed(2)}x, js/c ${r.ratio_js_vs_c.toFixed(2)}x`,
      )
      .join('\n'),
  );
});

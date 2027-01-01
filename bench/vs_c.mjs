// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Ruu against C on one shape of work: a tight arithmetic loop.
//
// This is not bench/run.mjs. That suite compares four kernels across the
// interpreter, the js backend, Node and C, and reports whole-process times so
// the ratio columns describe a program rather than a loop. This script answers
// a narrower question that a person was told a number for - "how much slower is
// Ruu than C at the same arithmetic in a tight loop" - so it times ONE shape at
// a time, states the shape in its own output, and prints the ratio with the
// inputs that produced it (iteration count, compiler, flags, reps).
//
// The 10.4x figure quoted to the user on 18 Dec had no artifact in this tree.
// Two kernels exist because "a tight loop of integer arithmetic" and "a tight
// loop of float arithmetic" are different claims with different ratios.
//
// Usage:
//   node bench/vs_c.mjs                  # full sizes, 5 reps each
//   node bench/vs_c.mjs --quick          # 20M iterations, 3 reps (for tests)
//   node bench/vs_c.mjs --only=arith_int # one kernel
//   node bench/vs_c.mjs --reps=9
//   node bench/vs_c.mjs --no-js          # skip the js backend column
//   node bench/vs_c.mjs --with-interp    # also time `ruu run` (slow: it is 100x+)
//
// Every implementation prints RESULT <checksum>; a mismatch exits non-zero.
// Needs zig for the llvm backend (RUU_ZIG, or zig on PATH).
//
// TWO C BASELINES, because the ratio moves with the C compiler as much as with
// anything else and the Ruu side is built by zig cc: `gcc -O2` is the
// documented stand-in used by bench/run.mjs, and `zig cc -O2` is the same C
// toolchain the llvm backend links with. Neither uses -ffast-math, so the float
// kernel compares the same IEEE operations on both sides. Quoting one without
// the other is how a comparison becomes a claim about the wrong thing.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = join(HERE, 'out');
const RESULTS = join(HERE, 'results');

const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const NO_JS = args.includes('--no-js');
const WITH_INTERP = args.includes('--with-interp');
const repsArg = args.find((a) => a.startsWith('--reps='));
const REPS = repsArg ? Number(repsArg.split('=')[1]) : QUICK ? 3 : 5;
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.split('=')[1].split(',') : null;

// What each kernel actually does. Printed in the table header so the ratio is
// never quoted without the work it describes.
const KERNELS = {
  arith_int: {
    shape: 'integer: two independent Park-Miller LCG chains, no calls, no allocation',
    full: 200000000,
    quick: 20000000,
  },
  arith_float: {
    shape: 'float64: multiply, add, compare, subtract, accumulate, no calls, no allocation',
    full: 200000000,
    quick: 20000000,
  },
};
const names = ONLY ? Object.keys(KERNELS).filter((k) => ONLY.includes(k)) : Object.keys(KERNELS);
if (names.length === 0) {
  console.error(`no kernel matched --only=${onlyArg.split('=')[1]}; known: ${Object.keys(KERNELS).join(', ')}`);
  process.exit(2);
}

const C_FLAGS = ['-O2'];
const ZIG = process.env.RUU_ZIG || 'zig';

function run(argv, opts = {}) {
  const t0 = performance.now();
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  const ms = performance.now() - t0;
  if (r.error) throw new Error(`${argv.join(' ')}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${argv.join(' ')} exited ${r.status}\n${r.stderr}`);
  return { ms, stdout: r.stdout };
}

function checksumOf(stdout) {
  const m = stdout.match(/^RESULT (\S+)$/m);
  return m ? m[1] : null;
}

function timeCmd(argv, reps, extra) {
  const full = extra ? [...argv, ...extra] : argv;
  let best = Infinity;
  let checksum = null;
  for (let i = 0; i < reps; i++) {
    const { ms, stdout } = run(full);
    best = Math.min(best, ms);
    const c = checksumOf(stdout);
    if (c === null) throw new Error(`no RESULT line from ${full.join(' ')}: ${stdout.slice(0, 200)}`);
    if (checksum === null) checksum = c;
    else if (c !== checksum) throw new Error(`unstable checksum from ${full.join(' ')}: ${c} vs ${checksum}`);
  }
  return { min: best, checksum };
}

mkdirSync(OUT, { recursive: true });
mkdirSync(RESULTS, { recursive: true });

const rows = [];
let failures = 0;

for (const k of names) {
  const spec = KERNELS[k];
  const iters = QUICK ? spec.quick : spec.full;
  const row = { kernel: k, shape: spec.shape, iterations: iters, reps: REPS };

  const cSrc = join(HERE, 'baselines', 'c', `${k}.c`);
  const cBin = join(OUT, `${k}-c`);
  run(['gcc', ...C_FLAGS, '-o', cBin, cSrc]);
  const c = timeCmd([cBin], REPS, QUICK ? ['quick'] : []);
  row.c_ms = c.min;

  // The same C source through the C toolchain the Ruu side links with.
  const zcBin = join(OUT, `${k}-zigc`);
  run([ZIG, 'cc', ...C_FLAGS, '-o', zcBin, cSrc]);
  const zc = timeCmd([zcBin], REPS, QUICK ? ['quick'] : []);
  row.zigc_ms = zc.min;

  const kernel = join(HERE, 'kernels', `${k}.ruu`);
  const llvmOut = join(OUT, `${k}-llvm`);
  run(['node', join(ROOT, 'bin/ruu.js'), 'build', kernel, '--backend=llvm', '--cap=args', `--out=${llvmOut}`], {
    env: { ...process.env, RUU_ZIG: ZIG },
  });
  const llvm = timeCmd([join(llvmOut, 'program')], REPS, QUICK ? ['quick'] : []);
  row.ruu_llvm_ms = llvm.min;
  row.ratio_llvm_vs_c = llvm.min / c.min;
  row.ratio_llvm_vs_zigc = llvm.min / zc.min;

  if (!NO_JS) {
    const jsOut = join(OUT, `${k}-js`);
    run(['node', join(ROOT, 'bin/ruu.js'), 'build', kernel, '--backend=js', '--cap=args', `--out=${jsOut}`]);
    const js = timeCmd(['node', join(jsOut, 'program.mjs')], REPS, QUICK ? ['quick'] : []);
    row.ruu_js_ms = js.min;
    row.ratio_js_vs_c = js.min / c.min;
    for (const [impl, r] of [['ruu-js', js]]) {
      if (r.checksum !== c.checksum) {
        failures++;
        console.error(`CHECKSUM MISMATCH ${k}: ${impl} gave ${r.checksum}, C gave ${c.checksum}`);
      }
    }
  }
  if (WITH_INTERP) {
    const interp = timeCmd(['node', join(ROOT, 'bin/ruu.js'), 'run', kernel, '--cap=args', '--', 'quick'], 2);
    row.ruu_interp_ms = interp.min;
    row.interp_note = 'always the quick size, and includes the check+lower+optimize front end';
    row.ratio_interp_vs_c = interp.min / c.min;
    if (interp.checksum !== c.checksum) {
      failures++;
      console.error(`CHECKSUM MISMATCH ${k}: ruu-interp gave ${interp.checksum}, C gave ${c.checksum}`);
    }
  }
  if (llvm.checksum !== c.checksum) {
    failures++;
    console.error(`CHECKSUM MISMATCH ${k}: ruu-llvm gave ${llvm.checksum}, C gave ${c.checksum}`);
  }
  if (zc.checksum !== c.checksum) {
    failures++;
    console.error(`CHECKSUM MISMATCH ${k}: c-zig gave ${zc.checksum}, C-gcc gave ${c.checksum}`);
  }
  row.checksum = c.checksum;
  rows.push(row);
}

const rec = {
  when: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  timed: 'whole-process wall time, min over reps; startup is a constant on both sides and is not subtracted',
  c_compiler: `gcc ${C_FLAGS.join(' ')}`,
  c_zig_compiler: `zig cc ${C_FLAGS.join(' ')} (the C toolchain the llvm backend links with)`,
  ruu_llvm: 'ruu build --backend=llvm (zig cc as the C toolchain), native executable',
  ruu_js: NO_JS ? null : 'ruu build --backend=js, run on node',
  ruu_interp: WITH_INTERP ? 'node bin/ruu.js run (interpreter; quick size, includes the front end)' : null,
  quick: QUICK,
  reps: REPS,
  rows,
};
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
writeFileSync(join(RESULTS, `vs_c-${stamp}.json`), JSON.stringify(rec, null, 2));
writeFileSync(join(RESULTS, 'vs_c.json'), JSON.stringify(rec, null, 2));

const fmt = (v) => (v == null ? '     -  ' : v >= 100 ? v.toFixed(0).padStart(7) : v.toFixed(1).padStart(7));
console.log('');
console.log(`host: node ${process.version} ${process.platform}/${process.arch}`);
console.log(`timed: ${rec.timed}`);
console.log(`C baselines: ${rec.c_compiler} (no -ffast-math), and ${rec.c_zig_compiler}`);
console.log(`Ruu native: ${rec.ruu_llvm}`);
if (rec.ruu_js) console.log(`Ruu js:     ${rec.ruu_js}`);
if (rec.ruu_interp) console.log(`Ruu interp: ${rec.ruu_interp}`);
console.log(`reps=${REPS} (min reported), quick=${QUICK}`);
console.log('');
for (const r of rows) {
  console.log(`${r.kernel}  (${r.iterations.toLocaleString('en-US')} iterations)`);
  console.log(`  work: ${r.shape}`);
  console.log(`  checksum ${r.checksum} agrees on every implementation`);
  console.log(`  c-gcc ${fmt(r.c_ms)} ms   c-zigcc ${fmt(r.zigc_ms)} ms   ruu-llvm ${fmt(r.ruu_llvm_ms)} ms   ` +
    `ratio llvm/gcc ${r.ratio_llvm_vs_c.toFixed(2)}x   ratio llvm/zigcc ${r.ratio_llvm_vs_zigc.toFixed(2)}x` +
    (r.ruu_js_ms != null ? `   ruu-js ${fmt(r.ruu_js_ms)} ms   ratio js/c ${r.ratio_js_vs_c.toFixed(2)}x` : '') +
    (r.ruu_interp_ms != null ? `   ruu-interp ${fmt(r.ruu_interp_ms)} ms   ratio interp/c ${r.ratio_interp_vs_c.toFixed(0)}x` : ''));
}
console.log('');
console.log('ratios are min-of-reps whole-process times on this host; compare them across runs of this script, not to other machines');

if (failures > 0) {
  console.error(`${failures} checksum mismatch(es)`);
  process.exit(1);
}

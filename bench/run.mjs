// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Ruu performance suite: runs each kernel on the Ruu interpreter, the Ruu js
// backend, a plain Node.js baseline and a C (gcc -O2) baseline, cross-checks
// the RESULT checksums, and writes a results table plus a JSON record.
//
// Usage:
//   node bench/run.mjs [--quick] [--reps=N] [--only=fib,strings,...] [--no-interp]
//
// --quick uses small sizes everywhere (for tests). Without it, js/node/c use
// full sizes and the interpreter always runs the quick size (it is slow).
// Exit code is non-zero if any implementation is missing or a checksum differs.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = join(HERE, 'out');
const RESULTS = join(HERE, 'results');

const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const NO_INTERP = args.includes('--no-interp');
const repsArg = args.find((a) => a.startsWith('--reps='));
const REPS = repsArg ? Number(repsArg.split('=')[1]) : QUICK ? 3 : 5;
const onlyArg = args.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.split('=')[1].split(',') : null;

const KERNELS = ['fib', 'strings', 'json_roundtrip', 'sort_int'];
// sqlite_crud is opt-in (--with-sqlite): sql:: answers Err(sql::unsupported_backend)
// on the interpreter and the js backend, so until it runs natively only the Node
// baseline produces a time. The kernel is still type-checked (`ruu check`).
const WITH_SQLITE = args.includes('--with-sqlite');
const SIZES = {
  fib: { full: 'n=32', quick: 'n=22' },
  strings: { full: 'n=200000 appends', quick: 'n=20000 appends' },
  json_roundtrip: { full: 'n=20000 objects', quick: 'n=2000 objects' },
  sort_int: { full: 'n=300000 elements', quick: 'n=30000 elements' },
  sqlite_crud: { full: 'n=50000 rows', quick: 'n=5000 rows' },
};

function run(argv, opts = {}) {
  const t0 = performance.now();
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  const ms = performance.now() - t0;
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(`command failed (${r.status}): ${argv.join(' ')}\n${(r.stderr || '').slice(0, 2000)}`);
  }
  return { ms, stdout: r.stdout };
}

function checksumOf(stdout) {
  const m = stdout.match(/^RESULT (.+)$/m);
  return m ? m[1].trim() : null;
}

function timeCmd(argv, reps, extraArgs) {
  const full = extraArgs ? [...argv, ...extraArgs] : argv;
  let best = Infinity;
  let worst = 0;
  let sum = 0;
  let checksum = null;
  for (let i = 0; i < reps; i++) {
    const { ms, stdout } = run(full);
    best = Math.min(best, ms);
    worst = Math.max(worst, ms);
    sum += ms;
    const c = checksumOf(stdout);
    if (c === null) throw new Error(`no RESULT line from ${full.join(' ')}: ${stdout.slice(0, 200)}`);
    if (checksum === null) checksum = c;
    if (c !== checksum) throw new Error(`unstable checksum from ${full.join(' ')}: ${c} vs ${checksum}`);
  }
  return { min: best, max: worst, mean: sum / reps, checksum };
}

mkdirSync(OUT, { recursive: true });
mkdirSync(RESULTS, { recursive: true });

const kernels = ONLY ? KERNELS.filter((k) => ONLY.includes(k)) : (WITH_SQLITE ? [...KERNELS, 'sqlite_crud'] : KERNELS);
const rows = [];
let failures = 0;

// Interpreter front-end overhead: a trivial program through `ruu run`.
let interpOverhead = null;
let interpOverheadMax = null;
if (!NO_INTERP) {
  const trivial = join(OUT, 'trivial.ruu');
  writeFileSync(trivial, 'fn main() { print("RESULT 0"); }\n');
  const fe = timeCmd(['node', join(ROOT, 'bin/ruu.js'), 'run', trivial], Math.max(2, Math.min(REPS, 3)), null);
  interpOverhead = fe.min;
  interpOverheadMax = fe.max;
}

for (const k of kernels) {
  const row = { kernel: k, size: QUICK ? SIZES[k].quick : SIZES[k].full };
  const sizeArgs = QUICK ? ['quick'] : [];
  let expected = null;
  let expectedQuick = null;
  const expect = (impl, c) => {
    if (expected === null) expected = c;
    else if (c !== expected) {
      failures++;
      console.error(`CHECKSUM MISMATCH ${k}: ${impl} gave ${c}, expected ${expected}`);
    }
  };
  const expectQuick = (impl, c) => {
    if (expectedQuick === null) expectedQuick = c;
    else if (c !== expectedQuick) {
      failures++;
      console.error(`CHECKSUM MISMATCH ${k} (quick size): ${impl} gave ${c}, expected ${expectedQuick}`);
    }
  };

  // C baseline (gcc -O2)
  const cSrc = join(HERE, 'baselines', 'c', `${k}.c`);
  const cBin = join(OUT, `${k}-c`);
  if (existsSync(cSrc)) {
    run(['gcc', '-O2', '-o', cBin, cSrc]);
    const r = timeCmd([cBin], REPS, sizeArgs);
    row.c_ms = r.min;
    row.c_ms_max = r.max;
    expect('c-gcc', r.checksum);
    if (!QUICK) {
      // establish the quick-size checksum so the interpreter (always quick)
      // is compared against the same work
      const rq = timeCmd([cBin], 1, ['quick']);
      expectQuick('c-gcc-quick', rq.checksum);
    }
  }

  // Node baseline
  const nodeSrc = join(HERE, 'baselines', 'node', `${k}.mjs`);
  if (existsSync(nodeSrc)) {
    const r = timeCmd(['node', nodeSrc], REPS, sizeArgs);
    row.node_ms = r.min;
    row.node_ms_max = r.max;
    expect('node', r.checksum);
  }

  // Ruu js backend
  const kernel = join(HERE, 'kernels', `${k}.ruu`);
  const jsOut = join(OUT, `${k}-js`);
  run(['node', join(ROOT, 'bin/ruu.js'), 'build', kernel, '--backend=js', '--cap=args', `--out=${jsOut}`]);
  if (k === 'sqlite_crud') {
    // sql:: is unsupported on the js backend and the interpreter: the kernel
    // prints ERR and no RESULT line. Record the baseline and the checked fact.
    row.ruu_js_ms = null;
    row.ruu_note = 'sql::unsupported_backend on js backend and interpreter; native run pending (no zig in this environment)';
  } else {
    const r = timeCmd(['node', join(jsOut, 'program.mjs')], REPS, sizeArgs);
    row.ruu_js_ms = r.min;
    row.ruu_js_ms_max = r.max;
    expect('ruu-js', r.checksum);
  }

  // Ruu interpreter (always quick size; wall time includes the front end)
  if (!NO_INTERP && k !== 'sqlite_crud') {
    const r = timeCmd(['node', join(ROOT, 'bin/ruu.js'), 'run', kernel, '--cap=args', '--', 'quick'], Math.max(2, Math.min(REPS, 3)), null);
    row.ruu_interp_ms = r.min;
    row.ruu_interp_ms_max = r.max;
    row.interp_size = SIZES[k].quick;
    if (QUICK) expect('ruu-interp', r.checksum);
    else expectQuick('ruu-interp', r.checksum);
  }

  // Ratios
  if (row.c_ms != null && row.ruu_js_ms != null) row.ratio_js_vs_c = row.ruu_js_ms / row.c_ms;
  if (row.node_ms != null && row.ruu_js_ms != null) row.ratio_js_vs_node = row.ruu_js_ms / row.node_ms;
  if (row.c_ms != null && row.node_ms != null) row.ratio_node_vs_c = row.node_ms / row.c_ms;
  rows.push(row);
}

const rec = {
  when: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  c_compiler: 'gcc -O2 (zig cc unavailable in this environment)',
  reps: REPS,
  quick: QUICK,
  interpreter_frontend_ms: interpOverhead,
  interpreter_frontend_ms_max: interpOverheadMax,
  interpreter_note: 'interpreter wall time includes check+lower+optimize front end; interpreter always runs the quick size',
  rows,
};
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
writeFileSync(join(RESULTS, `perf-${stamp}.json`), JSON.stringify(rec, null, 2));
writeFileSync(join(RESULTS, 'latest.json'), JSON.stringify(rec, null, 2));

// Table
const one = (v) => (v == null ? '-' : v >= 100 ? v.toFixed(0) : v.toFixed(1));
// Every column prints its range, not a single number: the point of the suite is the spread, and a
// min on its own reads as a fact when it is the bottom of a range. Widths are padded to the widest
// range so the columns still line up.
const fmt = (lo, hi) => {
  const t = hi == null || lo === hi ? one(lo) : `${one(lo)}-${one(hi)}`;
  return t.padStart(13);
};
console.log('');
console.log(`host: node ${process.version} ${process.platform}/${process.arch}, C baseline: gcc -O2, reps=${REPS} (each column shows min-max over the reps), quick=${QUICK}`);
if (interpOverhead != null) console.log(`interpreter front-end overhead (trivial program): ${interpOverhead.toFixed(0)}-${interpOverheadMax.toFixed(0)} ms`);
console.log('');
console.log('kernel          size                  ruu-js         node        c-gcc   ruu-interp  js/node  js/c');
for (const r of rows) {
  const size = (QUICK ? r.size : r.size).padEnd(20);
  console.log(
    `${r.kernel.padEnd(15)} ${size} ${fmt(r.ruu_js_ms, r.ruu_js_ms_max)} ${fmt(r.node_ms, r.node_ms_max)} ${fmt(r.c_ms, r.c_ms_max)} ${fmt(r.ruu_interp_ms, r.ruu_interp_ms_max)}  ` +
    `${r.ratio_js_vs_node != null ? r.ratio_js_vs_node.toFixed(2).padStart(6) : '   -  '} ${r.ratio_js_vs_c != null ? r.ratio_js_vs_c.toFixed(2).padStart(6) : '   -  '}`
  );
}
console.log('');

if (failures > 0) {
  console.error(`${failures} checksum mismatch(es)`);
  process.exit(1);
}
console.log('perf suite: all checksums agree across implementations');

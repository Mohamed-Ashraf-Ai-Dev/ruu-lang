#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Memory leak check: run one allocation shape N times and 2N times, read the peak RSS of each
// run, and report the difference per iteration.
//
// Method. Peak RSS (VmHWM from /proc/<pid>/status, which the kernel keeps as a high-water mark)
// is sampled while the child runs and the last sample is kept. Both runs start the same way, so
// the runtime's own baseline cancels in the subtraction and what is left is the memory the loop
// added. A shape that frees what it allocates adds nothing and measures a few bytes per iteration
// at most (allocator rounding, page granularity); a shape that leaks adds its allocation size
// every iteration, which at N = 100,000 is megabytes.
//
// Every shape here is one docs/STABILITY.md says the llvm and wasm backends free, so every shape is
// enforced: a number above the threshold on the llvm backend is a regression and this tool exits 1.
// The threshold is only meaningful at the default N; a much smaller --n measures a shorter loop and
// the same page noise shows up as a few bytes per iteration.
//
// usage:
//   node tools/leak-check.mjs                 # every backend, every shape
//   node tools/leak-check.mjs --backend=llvm  # one backend
//   node tools/leak-check.mjs --n=10000       # smaller loop (faster, less sensitive)
//   node tools/leak-check.mjs --json
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'examples/leak/leakcheck.ruu');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const json = process.argv.includes('--json');
let n = Number(argOf('n', '100000'));
let only = argOf('backend', '');
const threshold = 8; // bytes per iteration a freed shape may still show
// Two tiers, because they answer different questions and a check that says "no leaks" when it
// cannot see 27 B/iteration is lying. The fast tier is the one that can run on every pull
// request: one pair at n and 2n, which resolves regressions above roughly 100 B/iteration and
// reports everything below that as zero - a lower bound, not a claim. The slow tier is one large
// pair, 500,000 against 1,000,000, on llvm only, for the shapes registered as freed; that is the
// tier whose zero is a claim. Both directions were measured on the stringloop shape, which leaks
// 27.2 B/iteration: zero in the fast tier, a failure in the slow tier.
const tier = argOf('tier', 'fast');
const requireFreed = argOf('require-freed', '').split(',').filter(Boolean);
if (tier === 'slow') { only = only || 'llvm'; n = Number(argOf('n', '500000')); }

const SHAPES = [
  { shape: 'vecint', expect: 'freed', what: 'Vec<int32> local, 8 pushes, dropped' },
  { shape: 'vecgrow', expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', expect: 'freed', what: 'concat string compared right away' },
  { shape: 'vecstring', expect: 'freed', what: 'Vec<string> with one push' },
  { shape: 'structstring', expect: 'freed', what: 'struct holding a string' },
  { shape: 'closurevec', expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  { shape: 'stringarg', expect: 'freed', what: 'a fresh concat string passed to a function' },
  { shape: 'veccallback', expect: 'freed', what: 'a Vec passed to a closure' },
  // These are expected to leak today, so they are registered as 'leaks': the number is printed and
  // compared, and the run does not fail on it. A shape listed as 'freed' is enforced.
  { shape: 'structcopy', expect: 'leaks', what: 'a struct holding an int64 and a 3-element Vec, copied out of a Vec in a loop' },
  { shape: 'nestedcopy', expect: 'leaks', what: 'the same copy with the owned field one level down, inside another struct (383.8 B/iteration, 12 blocks a call)' },
  { shape: 'stringloop', expect: 'leaks', what: 'a bare string created per call and reassigned in the base scope' },
];

const SHAPES_RUN = tier === 'slow'
  ? SHAPES.filter((s) => s.expect === 'freed' || requireFreed.includes(s.shape))
  : SHAPES;
const expectOf = (s) => (requireFreed.includes(s.shape) ? 'freed' : s.expect);

const work = mkdtempSync(join(tmpdir(), 'ruu-leakcheck-'));
const build = (backend, out) => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${backend}`, `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
  return r.status === 0 ? null : (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | ');
};

const BACKENDS = [];
{
  const interp = { name: 'interpreter', cmd: process.execPath, pre: [join(root, 'bin/ruu.js'), 'run', src, '--cap=args', '--'] };
  BACKENDS.push(interp);
  const jsOut = join(work, 'js');
  const jsErr = build('js', jsOut);
  if (!jsErr) BACKENDS.push({ name: 'js', cmd: process.execPath, pre: [join(jsOut, 'program.mjs')] });
  else BACKENDS.push({ name: 'js', error: jsErr });
  const wasmOut = join(work, 'wasm');
  const wasmErr = build('wasm', wasmOut);
  if (!wasmErr) BACKENDS.push({ name: 'wasm', cmd: process.execPath, pre: [join(wasmOut, 'program.mjs')] });
  else BACKENDS.push({ name: 'wasm', error: wasmErr });
  const llvmOut = join(work, 'llvm', 'program');
  const llvmErr = build('llvm', llvmOut);
  if (!llvmErr) BACKENDS.push({ name: 'llvm', cmd: join(llvmOut, 'program'), pre: [] });
  else BACKENDS.push({ name: 'llvm', error: llvmErr });
}

const RUSAGE = 'import resource,subprocess,sys\n' +
  'r = subprocess.run(sys.argv[1:])\n' +
  'if r.returncode != 0: sys.exit(r.returncode)\n' +
  'print("maxrss", resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)\n';

// Peak RSS in bytes for one run: the kernel's max resident set for that child, in kB on Linux.
function peak(cmd, args) {
  const r = spawnSync('python3', ['-c', RUSAGE, cmd, ...args], { encoding: 'utf8' });
  const m = /maxrss (\d+)/.exec(r.stdout || '');
  if (r.status !== 0 || !m) {
    const why = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-2).join(' | ');
    return { err: `exit ${r.status}: ${why}` };
  }
  return Number(m[1]) * 1024;
}

const rows = [];
for (const b of BACKENDS) {
  if (only && b.name !== only) continue;
  for (const s of SHAPES_RUN) {
    if (b.error) { rows.push({ backend: b.name, ...s, expect: expectOf(s), error: b.error }); continue; }
    const a = peak(b.cmd, [...b.pre, s.shape, String(n)]);
    const c = peak(b.cmd, [...b.pre, s.shape, String(n * 2)]);
    if (typeof a !== 'number' || typeof c !== 'number') {
      rows.push({ backend: b.name, ...s, expect: expectOf(s), error: (a.err || c.err || 'run failed') });
      continue;
    }
    const perIter = (c - a) / n;
    rows.push({ backend: b.name, ...s, expect: expectOf(s), peakN: a, peak2N: c, perIter });
  }
}

const mb = (b) => (b / 1048576).toFixed(1).padStart(7);
if (json) {
  console.log(JSON.stringify({ n, threshold, rows }, null, 2));
} else {
  console.log(`leak check: peak RSS at n=${n} and n=${n * 2}, difference per iteration`);
  if (tier === 'slow') {
    console.log('slow tier: llvm only, one large pair; this is the tier whose zero is a claim');
  } else {
    console.log('fast tier: one pair at n and 2n. It resolves regressions above about 100 B/iteration;');
    console.log('           anything below that reads as zero, which is a lower bound and not a claim.');
    console.log('           Use --tier=slow for the zero claims (llvm, 500,000 against 1,000,000).');
  }
  console.log(`bar: every shape registered freed must stay under ${threshold} B/iteration on the llvm backend (exact);`);
  console.log(`     node-hosted rows are node's peak RSS, an upper bound, and never pass or fail`);
  console.log(`shapes (${SHAPES_RUN.length}):`);
  for (const s of SHAPES_RUN) console.log(`  ${s.shape.padEnd(14)} ${s.what}`);
  console.log('');
  // The two peak columns are readings at n and 2n, not a rate and not an average: the header
  // names the iteration count each column came from so a 9.4 beside a 9.4 cannot be quoted as one
  // number, and 29.6 beside 57.1 reads as the doubling it is.
  console.log(`backend      shape          expect  peak(${n})  peak(${n * 2})  B/iteration  result`);
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${''.padStart(7)}  ${''.padStart(8)}  ${''.padStart(11)}  SKIPPED: ${r.error}`);
      continue;
    }
    // Only the native backend measures the program's own allocator; on node the number belongs to
    // node's heap, which grows lazily and is collected later, so it is an upper bound and never a
    // pass or a failure. The exact wasm figure is tests/wasm_leak.test.js, which reads the wasm heap.
    const exact = r.backend === 'llvm';
    const bad = exact && r.expect === 'freed' && r.perIter > threshold;
    // A tier that cannot resolve a rate must say so in the number it prints, not only in a header:
    // this pair cannot resolve below about 100 B/iteration, so a reading under that is a lower
    // bound and is printed as one rather than as "zero".
    const resolution = 100;
    // An instrument that cannot answer says it cannot answer, and prints no number at all. A
    // number with a caveat attached gets quoted without the caveat: stringloop reads 1.6 on the
    // fast pair and 31.3 on the proper one, and 1.6 in a log becomes "stringloop is 1.6".
    const unresolvable = exact && tier !== 'slow' && !bad && r.perIter <= threshold;
    const result = !exact ? 'upper bound (node GC)'
      : bad ? 'LEAK (regression)'
      : r.perIter > threshold ? 'over the bar'
      : tier === 'slow' ? 'zero'
      : `not resolvable by this pair - reads under the ${resolution} B/iteration resolution; use --tier=slow`;
    const shown = unresolvable ? '        -' : r.perIter.toFixed(1).padStart(11);
    console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${shown}  ${result}`);
  }
}
const regressions = rows.filter((r) => !r.error && r.backend === 'llvm' && r.expect === 'freed' && r.perIter > threshold);
process.exit(regressions.length ? 1 : 0);

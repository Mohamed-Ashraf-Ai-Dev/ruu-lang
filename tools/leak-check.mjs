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
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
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
const n = Number(argOf('n', '100000'));
const only = argOf('backend', '');
const threshold = 8; // bytes per iteration a freed shape may still show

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
  // Regression shape: a string local in a function's base block, returned to the caller. It leaked
  // 32 B a call until the return-path free landed and it must stay at the floor.
  { shape: 'baseblock', expect: 'freed', what: 'a string local in a function base block, returned' },
  // A shape that leaks TODAY: a fresh call result assigned into an existing local. It is declared
  // leaking with the floor its own number must stay above, so the gate prints what is still leaking
  // instead of hiding it, and it fails the day the fixture stops leaking - because then the shape is
  // no longer exercising what it was written for and has to be flipped to `freed`, not quietly kept.
  // Judged by the live-block counter, not by RSS: measured at 100k and 200k iterations this shape
  // leaks exactly one block a call (LIVE 100,008 -> 200,008) while peak RSS moves 96 kB for 100k
  // more blocks, so RSS cannot see it. A shape invisible to one reader and visible to the other is
  // the reason the gate has two.
  { shape: 'assigncall', expect: 'leak', judge: 'blocks', min: 0.5, what: 'a fresh call result assigned into an existing local' },
];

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

// A flat line is not evidence that a program ran. A fixture that fails to build, dies on a missing
// capability or exits before the loop reports the same flat line as a program that freed everything,
// and the first version of another harness in this repo produced exactly that: a clean zero for every
// shape from a program that never executed. So every shape has to say it ran, in its own output, at
// the same n the measurement used.
// The exact reader: tools/leak/mtrack_live.c interposes malloc and prints the blocks still live at
// exit. It sees a leak that peak RSS cannot, and it costs a cc and an LD_PRELOAD.
function buildShim() {
  const so = join(work, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  return r.status === 0 ? so : null;
}
function liveRun(cmd, args, preload) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: preload } });
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  return m ? { blocks: Number(m[1]), bytes: Number(m[2]) } : null;
}

function ran(cmd, args, shape, count) {
  const r = spawnSync(cmd, [...args, shape, String(count)], { encoding: 'utf8' });
  const marker = `done ${shape} ${count}`;
  if (r.status !== 0) return `exit ${r.status}`;
  if (!(r.stdout ?? '').includes(marker)) return `no "${marker}" in its output`;
  return null;
}

const shim = buildShim();
const rows = [];

// The retention control, and the one shape that can never legitimately change its expectation.
// It is written in C on purpose. A Ruu shape cannot keep blocks alive past main's exit - the drop
// pass frees main's locals, which is the feature this lane extended - so a Ruu retention shape
// would stop retaining the day that work reached it. A control the compiler can fix away stops
// being a control the day it is fixed. This one lives where compiler work cannot reach it, and it
// must ALWAYS be positive: if the reader stops seeing these blocks, the reader is broken.
const SELFTEST = [
  { shape: 'retain', expect: 'leak', min: 0.5, what: 'C: blocks kept alive at exit, on purpose (reader control)',
    code: '#include <stdlib.h>\nint main(int c, char **v){ long n = c > 1 ? atol(v[1]) : 1000; for (long i = 0; i < n; i++){ char *p = malloc(32); if (!p) return 1; p[0] = (char)i; } return 0; }\n' },
  { shape: 'release', expect: 'freed', what: 'C: the same blocks released each iteration (reader control)',
    code: '#include <stdlib.h>\nint main(int c, char **v){ long n = c > 1 ? atol(v[1]) : 1000; for (long i = 0; i < n; i++){ char *p = malloc(32); if (!p) return 1; p[0] = (char)i; free(p); } return 0; }\n' },
];
for (const t of SELFTEST) {
  const srcf = join(work, `selftest_${t.shape}.c`);
  writeFileSync(srcf, t.code);
  const exe = join(work, `selftest_${t.shape}`);
  const cc = spawnSync('cc', ['-O0', '-o', exe, srcf], { encoding: 'utf8' });
  if (cc.status !== 0) { rows.push({ backend: 'selftest', ...t, judge: 'blocks', error: `cc failed: ${(cc.stderr || '').trim().split('\n').pop()}` }); continue; }
  const l1 = shim ? liveRun(exe, [String(n)], shim) : null;
  const l2 = shim ? liveRun(exe, [String(n * 2)], shim) : null;
  const a = peak(exe, [String(n)]);
  const b2 = peak(exe, [String(n * 2)]);
  rows.push({ backend: 'selftest', ...t, judge: 'blocks',
    blocks: l1 && l2 ? (l2.blocks - l1.blocks) / n : undefined,
    peakN: a, peak2N: b2, perIter: typeof a === 'number' && typeof b2 === 'number' ? (b2 - a) / n : 0,
    didRun: l1 && l2 ? null : 'the counter did not report' });
}
for (const b of BACKENDS) {
  if (only && b.name !== only) continue;
  for (const s of SHAPES) {
    if (b.error) { rows.push({ backend: b.name, ...s, error: b.error }); continue; }
    const a = peak(b.cmd, [...b.pre, s.shape, String(n)]);
    const c = peak(b.cmd, [...b.pre, s.shape, String(n * 2)]);
    if (typeof a !== 'number' || typeof c !== 'number') {
      rows.push({ backend: b.name, ...s, error: (a.err || c.err || 'run failed') });
      continue;
    }
    const perIter = (c - a) / n;
    const row = { backend: b.name, ...s, peakN: a, peak2N: c, perIter, didRun: ran(b.cmd, b.pre, s.shape, n) };
    if (s.judge === 'blocks' && b.name === 'llvm' && shim) {
      const l1 = liveRun(b.cmd, [...b.pre, s.shape, String(n)], shim);
      const l2 = liveRun(b.cmd, [...b.pre, s.shape, String(n * 2)], shim);
      if (l1 && l2) { row.blocks = (l2.blocks - l1.blocks) / n; row.bytesPerCall = (l2.bytes - l1.bytes) / n; }
    }
    rows.push(row);
  }
}

const mb = (b) => (b / 1048576).toFixed(1).padStart(7);
if (json) {
  console.log(JSON.stringify({ n, threshold, rows }, null, 2));
} else {
  console.log(`leak check: peak RSS at n=${n} and n=${n * 2}, difference per iteration`);
  console.log(`bar: every shape must stay under ${threshold} B/iteration on the llvm backend (exact);`);
  console.log(`     node-hosted rows are node's peak RSS, an upper bound, and never pass or fail`);
  console.log(`shapes (${SHAPES.length}):`);
  for (const s of SHAPES) console.log(`  ${s.shape.padEnd(14)} ${s.what}`);
  console.log('');
  console.log('backend      shape          expect  peak(n)  peak(2n)  B/iteration  result');
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${''.padStart(7)}  ${''.padStart(8)}  ${''.padStart(11)}  SKIPPED: ${r.error}`);
      continue;
    }
    // Only the native backend measures the program's own allocator; on node the number belongs to
    // node's heap, which grows lazily and is collected later, so it is an upper bound and never a
    // pass or a failure. The exact wasm figure is tests/wasm_leak.test.js, which reads the wasm heap.
    const exact = r.backend === 'llvm' || r.backend === 'selftest';
    // The unit belongs to the reader: a blocks-judged shape is compared against blocks per call, not
    // against the byte bar, or a one-block-a-call leak would pass as "1.0 is less than 8".
    const bar = r.judge === 'blocks' ? 0.5 : threshold;
    const floor = r.min ?? bar;
    const measured = r.judge === 'blocks' ? r.blocks : r.perIter;
    // A shape whose exact reader did not report is a failure, never a zero: the reader that was
    // asked to judge it did not answer, which is the same defect as a program that did not run.
    const silent = r.judge === 'blocks' && typeof r.blocks !== 'number';
    const bad = exact && (silent || (typeof measured === 'number'
      && (r.expect === 'leak' ? measured < floor : measured > bar)));
    const result = r.didRun ? `DID NOT RUN: ${r.didRun}`
      : !exact ? 'upper bound (node GC)'
      : r.expect === 'leak' && !bad ? `LEAK (known, tracked)${r.judge === 'blocks' ? ` ${r.blocks.toFixed(1)} blocks/call` : ''}`
      : silent ? 'NO ANSWER (the exact reader did not report; not a zero)'
      : bad && r.expect === 'leak' ? `LEAK MISSING (under its ${floor} floor: flip it to freed)`
      : bad ? 'LEAK (regression)'
      : (r.judge === 'blocks' ? r.blocks : r.perIter) > bar ? 'over the bar' : 'zero';
    console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${r.perIter.toFixed(1).padStart(11)}  ${result}`);
  }
}
// What this gate cannot see, printed on every run so nobody has to read the source to find out:
// - a program that allocates nothing reports zero, and that zero means nothing. `assigncall` is the
//   shape that must stay positive, and it is why a zero from a fixture is never taken on its own.
// - peak RSS is a high-water mark: a leak that is allocated and released inside one iteration shows
//   a flat line. A lost block of the same size does not. Two readers, two questions.
// - reachable-but-never-freed (a cache, a font loaded once) counts as live, so this is growth per
//   call, not a claim that nothing is leaked.
// - only the allocator path is seen; mmap, stack and static storage are invisible.
if (!json) {
  console.log('');
  console.log('cannot see: a program that allocates nothing (the leak shape above is what keeps a zero');
  console.log('            honest); a leak released inside the same iteration (flat RSS, real lost block);');
  console.log('            reachable-but-never-freed; anything outside the allocator path.');
}
// A shape that could not be built or run is a failure on the backend the gate enforces: the row is
// SKIPPED in the table, and a skipped row that exits zero is how a gate reports an all-clear for a
// program that never executed.
const failures = rows.filter((r) => (r.backend === 'llvm' || r.backend === 'selftest') && (r.error || r.didRun
  || (r.judge === 'blocks' && typeof r.blocks !== 'number')
  || (typeof (r.judge === 'blocks' ? r.blocks : r.perIter) === 'number'
    && (r.expect === 'leak' ? (r.judge === 'blocks' ? r.blocks : r.perIter) < (r.min ?? threshold)
      : (r.judge === 'blocks' ? r.blocks : r.perIter) > (r.judge === 'blocks' ? 0.5 : threshold)))));
if (!json && failures.length) {
  console.log('');
  for (const f of failures) {
    const seen = f.judge === 'blocks'
      ? (typeof f.blocks === 'number' ? `${f.blocks.toFixed(1)} blocks/call` : 'the exact reader did not report')
      : `${f.perIter.toFixed(1)} B/iteration`;
    const want = f.expect === 'leak'
      ? `at least ${f.judge === 'blocks' ? (f.min ?? 0.5) : (f.min ?? threshold)}` : `at most ${f.judge === 'blocks' ? 0.5 : threshold}`;
    console.log(`FAIL ${f.shape}: ${f.error ?? f.didRun ?? `${seen}, expected ${want}`}`);
  }
}
process.exit(failures.length ? 1 : 0);

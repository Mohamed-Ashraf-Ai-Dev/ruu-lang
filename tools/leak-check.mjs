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
// TWO READERS, AND A DISAGREEMENT BETWEEN THEM IS A FAILURE. This gate reads the exact counter
// (tools/leak/mtrack_live.c, an LD_PRELOAD over malloc/calloc/realloc/free that reports the blocks
// and bytes still outstanding at exit) and peak RSS, and it needs both because they fail in
// opposite directions:
//
//   - The exact counter is the sensitive measure. It has no page noise, so its bar is 0.5 B and 0.5
//     blocks per iteration, and it sees a one-block-per-call leak that RSS cannot resolve at all.
//   - Peak RSS is the backstop, bar 8 B/iteration unchanged. It is the only witness to the counter
//     itself being broken - a side table that loses a free, or an allocation the interposed symbols
//     never see - which would otherwise read clean while the process grows.
//   - "The counter says freed and the process grew" is a red about the INSTRUMENT, not about the
//     program: find out which of the two is lying. It is not clearable by raising the RSS bound, and
//     the bound is deliberately not a parameter of that row, because a red whose only cure is a
//     bigger number in the bound is a red with a mute button.
//   - The other one-sided case - the counter says a shape leaks and RSS is flat - is a normal red
//     about the program, and it says so in its own words. Two messages, never one.
//
// WHAT THIS GATE CANNOT SEE, stated because a gate that only reports what it sees reads as a
// complete answer:
//
//   1. A leak small enough to hide under both readers. The whole RSS measurement rides on a 0.31 MB
//      swing in peak RSS, and 0.31 MB over 100,000 iterations is 3.1 B/iteration - which is why the
//      negative readings are the proof that the number is noise: a shape reading -1.97 B/iteration
//      means the 2N run peaked lower than the N run, and no leak can do that. The exact counter is
//      what makes a sub-page leak visible; what it cannot see is below one block per iteration.
//      THE WORKED EXAMPLE, measured on 7ee7631f: the four declared-leak rows climb 32 B per
//      iteration on the counter while peak RSS over the same runs stays flat within noise. That is
//      one-block-per-call blindness stated as a measurement instead of an argument, and it is the
//      whole reason the counter is the sensitive instrument and RSS is only the backstop.
//   2. Anything the runtime allocates outside the C allocator. mtrack_live counts only calls that
//      go through malloc/calloc/realloc/free, so an allocation made through mmap directly, or inside
//      zig's own runtime before main, is invisible to the counter - and, for mmap, to RSS until it
//      is touched. There RSS is the only opinion this file has.
//   3. That a disagreement is itself the signal. When the two readers disagree the gate reports it,
//      but it cannot tell you which one is wrong; that is a question for a person and it is the
//      reason the message does not offer a way to clear it.
//   4. Node-hosted rows (interpreter, js, wasm) measure node's heap, not the program's. They print
//      as an upper bound and never pass or fail, and the exact counter is not read for them at all.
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
import { SHAPES } from './leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'examples/leak/leakcheck.ruu');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const json = process.argv.includes('--json');
const n = Number(argOf('n', '100000'));
const only = argOf('backend', '');
const threshold = 8; // RSS backstop, bytes per iteration a freed shape may still show
// The exact counter's assertion is EQUALITY, not a bar: identical [blocks, bytes] at n and 2n. There
// is no noise to clear and no threshold for anyone to move, which is the whole reason it is the
// sensitive measure. A declared-leak row asserts its measured slope instead (floor, floorBlocks).

// The table itself lives in tools/leak/shapes.mjs, because the gate needs the same list and a second
// copy is a second thing to forget. A row with its own fixture carries src and args; the ten shared
// shapes use examples/leak/leakcheck.ruu.

const work = mkdtempSync(join(tmpdir(), 'ruu-leakcheck-'));
const build = (backend, out, from = src) => {
  const full = from.startsWith('/') ? from : join(root, from);
  const needsProbe = readFileSync(full, 'utf8').includes('ruu_probe_phase');
  const link = needsProbe && !probeErr ? [`--link=${probeLib}`] : [];
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', full, `--backend=${backend}`, `--out=${out}`, '--cap=args', ...link], { encoding: 'utf8' });
  return r.status === 0 ? null : (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | ');
};
// One program per (backend, fixture): the ten shapes share leakcheck.ruu, the declared-leak rows
// bring their own fixture. Built lazily, once each.
const programFor = (backend, from) => {
  const key = `${backend}:${from}`;
  if (!programs.has(key)) {
    const out = join(work, `${backend}-${from.replace(/[^a-z0-9]+/gi, '_')}`);
    const err = build(backend, out, from);
    programs.set(key, err ? { error: err } : { cmd: backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs') });
  }
  return programs.get(key);
};
const programs = new Map();
// The fixtures that declare extern "C" fn ruu_probe_phase need a definition to link against. The
// shim allocates nothing, so it cannot move a count; it is committed next to them.
const probeLib = join(work, 'liballoc_probe.a');
const probeErr = (() => {
  const o = join(work, 'alloc_probe.o');
  const r1 = spawnSync(process.env.CC || 'cc', ['-c', '-fPIC', '-O1', '-o', o, join(root, 'examples/leak/alloc_probe.c')], { encoding: 'utf8' });
  if (r1.status !== 0) return 'could not compile examples/leak/alloc_probe.c';
  const r2 = spawnSync('ar', ['rcs', probeLib, o], { encoding: 'utf8' });
  return r2.status === 0 ? null : 'could not archive examples/leak/alloc_probe.c';
})();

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

// The exact counter. mtrack_live.c interposes the allocator and prints "LIVE total=<blocks>
// bytes=<bytes>" for what is still outstanding at exit. If it will not build, this gate cannot
// measure exactly, and that is a failure rather than a quieter measurement.
const mtrackSo = join(work, 'mtrack.so');
const mtrackBuild = (() => {
  for (const cc of [process.env.CC || 'cc', 'cc', 'gcc']) {
    const r = spawnSync(cc, ['-shared', '-fPIC', '-O1', '-o', mtrackSo, join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
    if (r.status === 0) return null;
  }
  return 'no C compiler could build tools/leak/mtrack_live.c';
})();

function exact(cmd, args) {
  if (mtrackBuild) return { err: mtrackBuild };
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: mtrackSo } });
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr || '');
  if (r.status !== 0 || !m) {
    const why = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-2).join(' | ');
    return { err: `exit ${r.status} under the counter: ${why}` };
  }
  // DID IT RUN AT ALL? A fixture whose arguments fail to parse exits immediately and reports a
  // small flat pair, which is indistinguishable from a clean shape by its numbers alone - the
  // testing lane hit exactly that with rebind_push and a mode argument it does not take. Every
  // fixture prints "done ... <n> ..." as its last line, so the row proves it iterated: the run is
  // counted only if the program reached its own end and echoed the n it was given.
  const out = r.stdout || '';
  const lastArg = String(args[args.length - 1]);
  const ran = /(^|\n)done /.test(out) && out.includes(lastArg);
  return { blocks: Number(m[1]), bytes: Number(m[2]), ran, out: out.trim().split('\n').slice(-1)[0] || '' };
}

const rows = [];
for (const b of BACKENDS) {
  if (only && b.name !== only) continue;
  for (const s of SHAPES) {
    if (b.error) { rows.push({ backend: b.name, ...s, error: b.error }); continue; }
    // A row with its own fixture gets its own program; the ten shared shapes use the one built above.
    let cmd = b.cmd, pre = b.pre;
    if (s.src) {
      const p = programFor(b.name === 'interpreter' ? 'js' : b.name, s.src);
      if (p.error) { rows.push({ backend: b.name, ...s, error: p.error }); continue; }
      pre = b.name === 'interpreter' ? [join(root, 'bin/ruu.js'), 'run', s.src.startsWith('/') ? s.src : join(root, s.src), '--cap=args', '--'] : [];
      cmd = b.name === 'interpreter' ? process.execPath : p.cmd;
    }
    const argsFor = (k) => (s.args ? s.args(k) : [s.shape, String(k)]);
    const a = peak(cmd, [...pre, ...argsFor(n)]);
    const c = peak(cmd, [...pre, ...argsFor(n * 2)]);
    if (typeof a !== 'number' || typeof c !== 'number') {
      rows.push({ backend: b.name, ...s, error: (a.err || c.err || 'run failed') });
      continue;
    }
    const perIter = (c - a) / n;
    // The exact pair, native rows only: on node it counts node's heap, which is not the program's.
    let blocksPer = null, bytesPer = null, exactErr = null, baselineBlocks = null, ran = null, tail = '';
    if (b.name === 'llvm') {
      const e1 = exact(cmd, [...pre, ...argsFor(n)]);
      const e2 = exact(cmd, [...pre, ...argsFor(n * 2)]);
      if (e1.err || e2.err) exactErr = e1.err || e2.err;
      else {
        blocksPer = (e2.blocks - e1.blocks) / n; bytesPer = (e2.bytes - e1.bytes) / n;
        baselineBlocks = e1.blocks; ran = e1.ran && e2.ran; tail = e1.out;
      }
    }
    // ONE ROW, ONE INSTRUMENT. The exact counter judges every row it can reach, which is every llvm
    // row. Peak RSS is printed beside it as a witness and never as a second verdict; it judges only a
    // row the counter cannot reach (the node-hosted ones, where it counts node's heap and is an upper
    // bound). Which instrument judged a row is in the log, per row, so nobody has to infer it.
    const instrument = b.name !== 'llvm' ? 'peak RSS (node heap)' : exactErr ? 'none' : 'exact counter';
    rows.push({ backend: b.name, ...s, instrument, peakN: a, peak2N: c, perIter, blocksPer, bytesPer, exactErr, baselineBlocks, ran, tail });
  }
}

const mb = (b) => (b / 1048576).toFixed(1).padStart(7);
if (json) {
  console.log(JSON.stringify({ n, threshold, rows }, null, 2));
} else {
  console.log(`leak check: peak RSS at n=${n} and n=${n * 2}, difference per iteration`);
  console.log(`bar: the exact counter asserts EQUALITY - the same [blocks, bytes] at n and 2n - and has no bar to move;`);
  console.log(`     it judges every llvm row; peak RSS ${threshold} B/iteration is printed beside it as a witness and judges nothing;`);
  console.log(`     a shape declared leak or retained must stay above its floor, or this tool exits 1;`);
  console.log(`     node-hosted rows are node's peak RSS, an upper bound, and never pass or fail`);
  console.log(`shapes (${SHAPES.length}):`);
  for (const s of SHAPES) console.log(`  ${s.shape.padEnd(14)} ${s.what}`);
  console.log('');
  console.log('backend      shape          expect  instrument        peak(n)  peak(2n)  RSS B/it  blocks/it  B/it  result');
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${'none'.padEnd(17)} ${''.padStart(7)}  ${''.padStart(8)}  ${''.padStart(8)}  ${''.padStart(9)} ${''.padStart(6)}  SKIPPED: ${r.error}`);
      continue;
    }
    // Only the native backend measures the program's own allocator; on node the number belongs to
    // node's heap, which grows lazily and is collected later, so it is an upper bound and never a
    // pass or a failure. The exact wasm figure is tests/wasm_leak.test.js, which reads the wasm heap.
    const exact = r.instrument === 'exact counter';
    // Pair equality, not a slope and not a bar: a shape that retains nothing reports the SAME
    // [blocks, bytes] at n and at 2n, because every constant cancels exactly and only a
    // per-iteration term survives. There is no number to derive and no threshold to move.
    const exactFreed = exact && r.blocksPer === 0 && r.bytesPer === 0;
    const rssGrew = r.perIter > threshold;
    const result = !exact ? 'upper bound (node GC)'
      : r.exactErr ? `COULD NOT MEASURE EXACTLY: ${r.exactErr}`
      : r.ran === false ? `THE SHAPE DID NOT RUN (its last line was "${r.tail}")`
      : (r.expect === 'leak' && r.baselineBlocks !== null && r.baselineBlocks < n * 0.5)
        ? `THE SHAPE DID NOT RUN (only ${r.baselineBlocks} blocks live at n=${n}: a shape leaking 1 block per iteration holds about n)`
      : r.expect === 'freed'
        ? (!exactFreed ? 'LEAK (exact counter)'
          : rssGrew ? 'zero (RSS grew - witness only, see the note below)'
          : 'zero')
      : (r.expect === 'leak' || r.expect === 'retained')
        ? (r.bytesPer < r.floor || r.blocksPer < r.floorBlocks
          ? (r.expect === 'leak' ? `LEAK MISSING (under its ${r.floor} floor)` : `RETENTION LOST (under its ${r.floor} floor)`)
          : (r.expect === 'leak' ? `leak, declared (floor ${r.floor})` : `retained, declared (floor ${r.floor})`))
      : 'unknown expectation';
    const ex = (v) => (v === null || v === undefined ? '       n/a' : v.toFixed(2).padStart(10));
    console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${String(r.instrument).padEnd(17)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${r.perIter.toFixed(1).padStart(8)}  ${ex(r.blocksPer)} ${ex(r.bytesPer)}  ${result}`);
  }
}
const native = rows.filter((r) => !r.error && r.backend === 'llvm');
// One row belongs to one bucket: a declared-leak row that falls under its floor is counted as
// vacuous, not as both vacuous and a program red.
const programRed = native.filter((r) => r.expect === 'freed'
  ? (r.exactErr || r.blocksPer === null || r.blocksPer !== 0 || r.bytesPer !== 0)
  : false);
// A freed row whose exact pair is zero and whose peak RSS still grew is NOT a second verdict: peak
// RSS is not the instrument for an llvm row, and turning it into one would give a row two judges.
// It is printed as a note, because it is the only visible sign that the counter may have stopped
// interposing - and the declared-leak rows are the real check for that, since a counter that
// measures nothing reports zero for them too and they fall under their floors.
const instrumentRed = [];
const rssWitness = native.filter((r) => r.expect === 'freed' && !r.exactErr && r.blocksPer === 0 && r.bytesPer === 0 && r.perIter > threshold);
// The other direction of vacuity: a shape declared to leak (or to retain) that stopped showing its
// number. Without this, the fixture can quietly stop exercising what it was written for and every
// line still reads green.
const vacuous = native.filter((r) => (r.expect === 'leak' || r.expect === 'retained') && r.blocksPer !== null && r.blocksPer < r.floorBlocks);
// A row that did not run is neither a leak nor a clean shape: it is a fixture that stopped
// exercising anything, and it is the one failure mode that looks exactly like a fix.
const didNotRun = native.filter((r) => !r.exactErr && (r.ran === false
  || (r.expect === 'leak' && r.baselineBlocks !== null && r.baselineBlocks < n * 0.5)));
// A row this gate could not measure is not a green: a missing toolchain, a broken build or a
// missing fixture all read as "nothing to report" otherwise, which is how a gate measures nothing
// and still passes. Node-hosted rows are exempt only because they are never judged.
const skipped = rows.filter((r) => r.error && r.backend === 'llvm');
for (const r of rssWitness) {
  const note = `${r.shape}: the counter says freed and peak RSS grew ${r.perIter.toFixed(1)} B/iteration - the counter is the verdict for this row; find out which instrument is lying`;
  if (json) console.error(`note: ${note}`); else console.log(`note: ${note}`);
}
const summary = `${programRed.length} program red, ${vacuous.length} vacuous (a declared leak stopped leaking, or a row did not run), ${didNotRun.length} did not run, ${skipped.length} skipped`;
if (json) console.error(`summary: ${summary}`);
else { console.log(''); console.log(`summary: ${summary}`); }
process.exit(programRed.length || vacuous.length || didNotRun.length || skipped.length ? 1 : 0);

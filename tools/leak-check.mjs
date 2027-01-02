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
import { judge, exactFreed, sgn, exactNum, capVerdict } from './leak/verdict.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'examples/leak/leakcheck.ruu');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const json = process.argv.includes('--json');
const n = Number(argOf('n', '100000'));
const only = argOf('backend', '');
// A NAMED SUBSET, so the one row a change just added can be measured in the tool that owns the
// arithmetic without a 43-row run. It is a measuring flag and not a gate: leak-gate still derives its
// expected set from the whole table and reds a log with rows missing. A partial run therefore SAYS it
// is partial, with the count it left out and their names, because a subset that reports like the whole
// table is how "0 red" comes to mean nothing.
const onlyRows = (argOf('rows', '') || '').split(',').map((x) => x.trim()).filter(Boolean);
const unknownRows = onlyRows.filter((x) => !SHAPES.some((s) => s.shape === x));
if (unknownRows.length) { console.error(`leak check: no row named ${unknownRows.join(', ')}`); process.exit(2); }
const TABLE = onlyRows.length ? SHAPES.filter((s) => onlyRows.includes(s.shape)) : SHAPES;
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
// A WRONG FREE IS NOT A NUMBER THAT IS TOO HIGH. It is a program that reads its own freed memory and
// prints something plausible, and no counter on this page can see it: mtrack_live counts what is
// outstanding, mtrack_site counts where it came from, dfree sees a second free. tools/leak/mprotect_uaf.c
// is the instrument that can, because a freed block is mprotected PROT_NONE and never handed back, so
// the next read or write faults with the address and the instruction.
// IT CANNOT RUN THE WHOLE TABLE: every allocation gets its own mapping and a guard page, which is fine
// at n=2 and hopeless at n=100,000. So it runs a NAMED SUBSET at a small n - a wrong free faults at
// n=1 - and a non-zero exit is the failure, because the shim exits 4 on a fault and 3 when its own
// bookkeeping cannot answer. The subset is the shapes the board has written frees for: a struct field,
// an optional payload, a spawn payload, a Vec element field and a match arm.
const mprotectMode = process.argv.includes('--mprotect');
// THE SUBSET IS PICKED BY WHAT THE BOARD HAS WRITTEN FREES FOR, one row each, and every name here is a
// row in tools/leak/shapes.mjs so the fixture and the arguments come from the same place the table reads
// them: the struct field (return-built-string-field), a struct's own Vec field (field-vec-three), a store
// into a local whose source was then cleared (local-store-after-clear, the shape the shim itself found),
// a wrapper's block freed at the call site (result-rand-int-in), the spawn payload (spawn-owned-value), an
// optional payload (spawn-owned-nested-optional), a Vec element's field (vec-element-string-field) and a
// match arm's payload (match-arm-payload-escape). The spawn and optional rows land with #922, so on a tree
// before it those two SKIP by name rather than fail - a subset that reported a missing row as a wrong free
// would be the false red this file exists to avoid.
const MPROTECT_SUBSET = (argOf('mprotect-rows', '') || [
  'return-built-string-field', 'field-vec-three', 'local-store-after-clear', 'result-rand-int-in',
  'spawn-owned-value', 'spawn-owned-nested-optional', 'vec-element-string-field', 'match-arm-payload-escape',
].join(',')).split(',').map((x) => x.trim()).filter(Boolean);
const mprotectN = Number(argOf('mprotect-n', '2'));
if (mprotectMode) {
  const so = join(work, 'mprotect_uaf.so');
  // THE SHIM'S SOURCE PATH IS OVERRIDABLE SO THIS MODE'S REFUSAL CAN BE SEEN. Every fixture in the tree
  // is clean today - struct_local was the one that faulted and it was fixed - so a tree-wide run exits 0
  // and proves only half of what the mode claims. RUU_MPROTECT_C points the build at a shim that faults,
  // which is how the FAILED branch below is exercised through the real code path instead of by reading it.
  const shimSrc = process.env.RUU_MPROTECT_C || join(root, 'tools/leak/mprotect_uaf.c');
  let soErr = null;
  for (const cc of [process.env.CC || 'cc', 'cc', 'gcc']) {
    const r = spawnSync(cc, ['-shared', '-fPIC', '-O1', '-o', so, shimSrc, '-ldl'], { encoding: 'utf8' });
    if (r.status === 0) { soErr = null; break; }
    soErr = (r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' | ');
  }
  if (soErr) { console.error(`leak check: could not build tools/leak/mprotect_uaf.c: ${soErr}`); process.exit(2); }
  console.log(`mprotect: ${MPROTECT_SUBSET.length} row${MPROTECT_SUBSET.length === 1 ? '' : 's'} at n=${mprotectN}, one mapping a block, a fault is the failure`);
  // A FAULT AND A BUILD FAILURE ARE NOT THE SAME RED. A fixture that will not build means this row
  // measured nothing, and reporting it as a wrong free would accuse the compiler of the toolchain's
  // absence - the exact confusion the nightly differential's exit-1 case statement exists to prevent.
  let bad = 0, buildBad = 0, skipped = 0;
  for (const name of MPROTECT_SUBSET) {
    const s = SHAPES.find((x) => x.shape === name);
    // A SUBSET THAT NAMES A ROW THIS TREE DOES NOT HAVE IS NOT AN ERROR: rows land at different times
    // and the same command has to be runnable on a tree one PR behind. It says so and counts itself,
    // because a skip nobody sees is the shape this whole file exists to refuse.
    if (!s) { skipped++; console.log(`mprotect ${name.padEnd(32)} SKIP no such row in this table`); continue; }
    if (!s.src) { skipped++; console.log(`mprotect ${name.padEnd(32)} SKIP no fixture of its own`); continue; }
    const out = join(work, `mp-${name.replace(/[^a-z0-9]+/gi, '_')}`);
    const bErr = build('llvm', out, s.src);
    if (bErr) { console.log(`mprotect ${name.padEnd(32)} BUILD FAILED ${bErr}`); buildBad++; continue; }
    const args = (s.args ? s.args(mprotectN) : [String(mprotectN)]).map(String);
    const r = spawnSync(join(out, 'program'), args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
    const err = (r.stderr || '').trim();
    const fires = /MPROTECT_UAF fires=0/.test(err);
    if (r.status === 0 && fires) { console.log(`mprotect ${name.padEnd(32)} clean exit 0, fires=0`); continue; }
    bad++;
    const fault = err.split('\n').find((l) => l.startsWith('MPROTECT_UAF')) || err.split('\n').slice(-1)[0] || '(no stderr)';
    console.log(`mprotect ${name.padEnd(32)} FAILED exit ${r.status}: ${fault}`);
  }
  const ran = MPROTECT_SUBSET.length - skipped;
  if (bad) console.log(`mprotect: ${bad} of ${ran} rows faulted - a wrong free is a fault, not a number`);
  else if (buildBad) console.log(`mprotect: nothing measured - ${buildBad} of ${ran} rows did not build, which is the toolchain and not the compiler`);
  else console.log(`mprotect: all ${ran} rows clean${skipped ? `, ${skipped} skipped` : ''}`);
  process.exit(bad ? 1 : buildBad ? 2 : 0);
}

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
  const m = /LIVE total=(\d+) bytes=(\d+) load=([\d.]+) lost_insert=(\d+) lost_chain=(\d+) allocs=(\d+)/.exec(r.stderr || '');
  if (r.status !== 0 || !m) {
    const why = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-2).join(' | ');
    return { err: `exit ${r.status} under the counter: ${why}` };
  }
  // DID IT RUN AT ALL? A fixture whose arguments fail to parse exits immediately and reports a
  // small flat pair, which is indistinguishable from a clean shape by its numbers alone - the
  // testing lane hit exactly that with rebind_push and a mode argument it does not take. Every
  // fixture prints "done ... <n> ..." as its last line, so the row proves it iterated: the run is
  // counted only if the program reached its own end and echoed the n it was given.
  const allocs = Number(m[6]);
  const out = r.stdout || '';
  // The runner pads numeric arguments to a constant width (see argsFor), so the echo is compared
  // against the VALUE the fixture parsed, not against the text that carried it: `000000500000` is
  // the argument, and every fixture prints the n it parsed, which is `50000`.
  const lastArgRaw = String(args[args.length - 1]);
  const lastArg = /^\d+$/.test(lastArgRaw) ? String(Number(lastArgRaw)) : lastArgRaw;
  const ran = /(^|\n)done /.test(out) && out.includes(lastArg);
  // THE NUMBER'S HEALTH, not only the number. The counter counts the insertions it dropped and the
  // probe chains it truncated, so a saturated reading is a fact rather than a plausible figure: at
  // its ceiling it used to report 0.10 blocks per iteration for a shape that produces 2.00.
  const lostInsert = Number(m[4]), lostChain = Number(m[5]);
  const saturated = /LIVE SATURATED/.test(r.stderr || '');
  // THE WHOLE OUTPUT, not only its last line: a row whose value is printed before its summary line
  // could not be judged on that value at all, and two of the three rows that declare one print their
  // answer first. Capped so a fixture that prints per iteration cannot make this the memory cost.
  const lines = out.trim() === '' ? [] : out.trim().split('\n').slice(0, 64);
  return {
    blocks: Number(m[1]), bytes: Number(m[2]), load: Number(m[3]), lostInsert, lostChain, saturated, allocs,
    ran, lines, out: lines.length ? lines[lines.length - 1] : '',
  };
}

const rows = [];
for (const b of BACKENDS) {
  if (only && b.name !== only) continue;
  for (const s of TABLE) {
    if (b.error) { rows.push({ backend: b.name, ...s, error: b.error }); continue; }
    // A row with its own fixture gets its own program; the ten shared shapes use the one built above.
    let cmd = b.cmd, pre = b.pre;
    if (s.src) {
      const p = programFor(b.name === 'interpreter' ? 'js' : b.name, s.src);
      if (p.error) { rows.push({ backend: b.name, ...s, error: p.error }); continue; }
      pre = b.name === 'interpreter' ? [join(root, 'bin/ruu.js'), 'run', s.src.startsWith('/') ? s.src : join(root, s.src), '--cap=args', '--'] : [];
      cmd = b.name === 'interpreter' ? process.execPath : p.cmd;
    }
    // A ROW'S OWN n. A row whose live set would exceed the counter's capacity at the run's n is
    // measured at its own, and its line says which - a row asserted above the ceiling is a row
    // whose reading is the instrument, which is exactly what happened at n=1e6 to rebind-push.
    const rowN = s.n ? Math.min(n, s.n) : n;
    // THE ARGUMENT'S LENGTH IS PART OF WHAT IS MEASURED, so every numeric argument is zero-padded to a
    // constant width. The runtime keeps argv alive for the program's life and the live total at exit
    // carries 2 bytes for every character of the argument: vecint reads 4237 bytes at argv `500000`,
    // 4239 at `1000000`, and 4239 again at `0500000` - the same n, one character longer. The exact pair
    // compares [blocks, bytes] at n and 2n for EQUALITY, so a pair whose two sizes have different digit
    // counts fails on those 2 bytes alone, and it does so at EVERY decade: 50,000 against 100,000,
    // 999,999 against 1,000,000, 500,000 against 1,000,000. It is not a leak - blocks stay flat, 8 at
    // both sizes - and a WARM-UP DOES NOT TOUCH IT, because the two readings are two separate processes
    // with two different command lines and there is no warm state to reach; the difference is in the
    // input the instrument feeds each process. Padding makes the pair exact again. The fixtures parse
    // leading zeros, so `program vecint 000500000` prints "done vecint 500000". DO NOT fix a future red
    // here by choosing a luckier n: the residual follows the digit count, not the size.
    const ARG_WIDTH = 12;
    const padArg = (a) => (/^\d+$/.test(a) ? a.padStart(ARG_WIDTH, '0') : a);
    const argsFor = (k) => (s.args ? s.args(k) : [s.shape, String(k)]).map(padArg);
    const a = peak(cmd, [...pre, ...argsFor(rowN)]);
    const c = peak(cmd, [...pre, ...argsFor(rowN * 2)]);
    if (typeof a !== 'number' || typeof c !== 'number') {
      rows.push({ backend: b.name, ...s, error: (a.err || c.err || 'run failed') });
      continue;
    }
    const perIter = (c - a) / rowN;
    // The exact pair, native rows only: on node it counts node's heap, which is not the program's.
    let blocksPer = null, bytesPer = null, exactErr = null, baselineBlocks = null, ran = null, tail = '', outputLines = null;
    // THE NUMBER THAT FAILED, undivided. The pair is judged on an exact zero, so the verdict has to
    // print the residual rather than the two-decimal quotient: a row that prints 0.00 and is called a
    // leak tells a reader nothing.
    let exactDeltaBlocks = null, exactDeltaBytes = null;
    let boundedBytes = null, boundedAt = null, exactLoad = null, exactLive = null, allocsPer = null;
    // A ROW THAT DECLARES A TOTAL IS MEASURED, whatever its kind. This ran only for `kind: 'bounded'`,
    // so a freed row carrying capBytes had its total read nowhere - and then judged nowhere either,
    // because the verdict took the freed branch first. Two holes with one shape: the cap was treated
    // as a property of a kind rather than as a fact about the row.
    if (b.name === 'llvm' && (s.kind === 'bounded' || typeof s.capBytes === 'number')) {
      // A bounded row is not a rate: it asserts a total at a named n, because its per-iteration
      // rate falls with n and a rate floor would be a claim about n that nobody made.
      const atN = s.atN || rowN;
      const e = exact(cmd, [...pre, ...argsFor(atN)]);
      if (e.err) exactErr = e.err;
      else if (e.saturated || e.lostInsert || e.lostChain) exactErr = `COUNTER SATURATED at n=${atN}: every number here is void`;
      else { boundedBytes = e.bytes; boundedAt = atN; ran = e.ran; tail = e.out; exactLoad = e.load; exactLive = e.blocks; }
    }
    if (b.name === 'llvm') {
      const e1 = exact(cmd, [...pre, ...argsFor(rowN)]);
      const e2 = exact(cmd, [...pre, ...argsFor(rowN * 2)]);
      if (e1.err || e2.err) exactErr = e1.err || e2.err;
      else if (e1.saturated || e2.saturated || e1.lostInsert || e2.lostInsert || e1.lostChain || e2.lostChain) {
        // NOT A MEASUREMENT. The counter knows it lost blocks, so the number is void and the tool
        // refuses rather than printing a figure somebody could compare against a floor.
        exactErr = `COUNTER SATURATED at n=${rowN} (load ${e1.load}, lost_insert ${e1.lostInsert}, lost_chain ${e1.lostChain}) or n=${rowN * 2} (load ${e2.load}, lost_insert ${e2.lostInsert}, lost_chain ${e2.lostChain}): this row's live set is above the counter's capacity, so every number here is void`;
        exactLoad = e1.load;
      } else {
        blocksPer = (e2.blocks - e1.blocks) / rowN; bytesPer = (e2.bytes - e1.bytes) / rowN;
        // HOW MANY TIMES THE SHAPE ASKED FOR MEMORY, per iteration. A freed row's flat pair is
        // evidence only if the shape built something: a fixture that constructs a static literal
        // allocates nothing at all, so its pair is flat for the same reason an empty loop's is.
        allocsPer = (e2.allocs - e1.allocs) / rowN;
        exactDeltaBlocks = e2.blocks - e1.blocks; exactDeltaBytes = e2.bytes - e1.bytes;
        baselineBlocks = e1.blocks; ran = e1.ran && e2.ran; tail = e1.out; outputLines = e1.lines;
        exactLoad = e1.load; exactLive = e1.blocks;
      }
    }
    // ONE ROW, ONE INSTRUMENT. The exact counter judges every row it can reach, which is every llvm
    // row. Peak RSS is printed beside it as a witness and never as a second verdict; it judges only a
    // row the counter cannot reach (the node-hosted ones, where it counts node's heap and is an upper
    // bound). Which instrument judged a row is in the log, per row, so nobody has to infer it.
    const instrument = b.name !== 'llvm' ? 'peak RSS (node heap)' : exactErr ? 'none' : 'exact counter';
    // THE ANSWER, NOT ONLY THE COUNT. A freed row can read a perfect zero while the program's own
    // value is wrong: a free that lands on the wrong block, a load that reads before the store, a
    // reordering that leaves the pair flat and the arithmetic gone. The pair is about blocks and
    // cannot see any of that. A row that declares its printed answer - ranAnswer, a function of the n
    // the row ran at - is judged on that answer as well, so the value and the count fail together.
    // A ROW WITH NO DECLARED ANSWER IS NOT JUDGED ON ONE, AND THAT IS NOT A HOLE A ROW CAN SLIP
    // THROUGH BY SAYING NOTHING: every expect-leak row either declares an answer or names in the
    // table why it cannot (answerNone, the echo-only rows, whose output catches a loop that stops
    // short and cannot catch wrong arithmetic), and tests/leak_answer_coverage.test.js reds a row
    // that carries neither. The declaration is what makes the row catchable; the exemption is a
    // sentence somebody had to write.
    // A ROW DECLARES EITHER ITS WHOLE PRINTED ANSWER (answerLines, in order from the first line) OR
    // JUST ITS LAST LINE (ranAnswer). answerLines exists because a row can print its value BEFORE its
    // summary line - the ownership rows print acc on the line above done - and a last-line check
    // could not see it. Which form a row uses is a fact about where its fixture prints, so neither
    // form is the default and neither carries a count: a count here is what went stale before.
    let answerExpected = null, answerActual = null, answerWrong = false, answerWhy = null;
    if (typeof s.answerLines === 'function') {
      const want = s.answerLines(rowN);
      const got = (outputLines || []).slice(0, want.length);
      answerExpected = want.join(' | ');
      answerActual = got.join(' | ');
      if (!exactErr) {
        for (let i = 0; i < want.length; i++) {
          if (got[i] !== want[i]) {
            answerWrong = true;
            answerWhy = `line ${i + 1} of its output is "${got[i] ?? ''}", and the row declares "${want[i]}"`;
            break;
          }
        }
      }
    } else if (typeof s.ranAnswer === 'function') {
      answerExpected = s.ranAnswer(rowN);
      answerActual = tail === '' ? null : tail;
      answerWrong = !exactErr && answerActual !== answerExpected;
      if (answerWrong) answerWhy = `the fixture printed "${answerActual}" at n=${rowN}, and the row declares "${answerExpected}"`;
    }
    rows.push({ backend: b.name, ...s, instrument, rowN, exactLive, exactLoad, peakN: a, peak2N: c, perIter, blocksPer, bytesPer, exactDeltaBlocks, exactDeltaBytes, boundedBytes, boundedAt, exactErr, baselineBlocks, allocsPer, ran, tail, knownDefect: s.knownDefect || null, answerExpected, answerActual, answerWrong, answerWhy });
  }
}

// THE VERDICT IS ASSIGNED ON BOTH OUTPUT PATHS. It used to be computed inside the table's else
// branch, so `--json` printed rows with no verdict at all: the same tree, one command apart, read
// exit 0 in text and exit 1 in JSON, and the gate reads the JSON, so it inherited the red. A verdict
// that only exists on the path a human reads is not a verdict.
function rowVerdict(r) {
  const exact = r.instrument === 'exact counter';
  // Pair equality, not a slope and not a bar: a shape that retains nothing reports the SAME
  // [blocks, bytes] at n and at 2n, because every constant cancels exactly and only a
  // per-iteration term survives. There is no number to derive and no threshold to move.
  // Named apart from the imported exactFreed(r): this one also says the row was judged by the exact
  // counter at all, and shadowing the import made the shared judge unreachable at runtime.
  const pairIsZero = exact && exactFreed(r);
  const rssGrew = r.perIter > threshold;
  // THE CAP'S SENTENCE COMES FIRST AND FROM THE SHARED JUDGE, so a row over its declared total
  // cannot print the same "zero" as a row under it. Without this the comparison existed in
  // programRed (the exit code) and nowhere in the line a reader actually looks at.
  const capSaid = capVerdict(r);
  return capSaid ? capSaid : !exact ? (r.backend === 'llvm' ? `NOT A MEASUREMENT: ${String(r.exactErr || 'no exact reading').slice(0, 160)}` : 'upper bound (node GC)')
    : r.exactErr ? `COULD NOT MEASURE EXACTLY: ${r.exactErr}`
    : r.ran === false ? `THE SHAPE DID NOT RUN (its last line was "${r.tail}")`
    : (r.expect === 'leak' && r.kind !== 'bounded' && r.baselineBlocks !== null && r.baselineBlocks < (r.rowN || n) * 0.5)
      ? `THE SHAPE DID NOT RUN (only ${r.baselineBlocks} blocks live at n=${n}: a shape leaking 1 block per iteration holds about n)`
    // THE VERDICT ITSELF LIVES IN tools/leak/verdict.mjs, because tools/leak-gate.mjs judges the same
    // rows from this tool's JSON and the two copies had already drifted. What stays here is the one
    // thing only this tool knows: peak RSS beside a zero row, which is a witness and not a verdict.
    : r.kind === 'bounded' && r.boundedBytes === null ? 'COULD NOT MEASURE EXACTLY'
    // A WRONG ANSWER IS NOT A WITNESS CASE. This branch used to answer before judge() was consulted at
    // all, so a freed row whose count was zero and whose RSS grew was called green without the shared
    // judge ever reading its declared answer: `--rows=field-read-on-call-result` with the row declaring
    // 1,999,001 where the fixture printed 1,999,000 exited 0 and printed "zero (RSS grew)", while the
    // gate, which judges the same JSON through tools/leak/verdict.mjs, red it. A witness that answers
    // IN PLACE OF the judge is a comparator that can pass without comparing. The witness still replaces
    // the word "zero" on a clean row; it does not get to hide a red one.
    //
    // THE FLOOR, SAID OUT LOUD, because the filter below is a RATIO and a ratio of a quantity that can be
    // zero has no floor: `perIter > WITNESS_RATIO * Math.max(bytesPer, 0)` reduces to `perIter > 0` on a
    // freed row, whose counted bytes are zero by definition, so on those rows the only real floor is the
    // 8 B/iteration bar. That is why the witness is a note about the instrument and never a verdict, and
    // why it must not answer before the judge: on a clean row the same program read +30.7, +47.1, +92.2
    // and -75.8 B/iteration across four runs against 9.2-9.7 MB peaks, so the bar is a coin toss there.
    : r.expect === 'freed' && pairIsZero && rssGrew && !r.answerWrong ? 'zero (RSS grew - witness only, see the note below)'
    : judge(r);
}
for (const r of rows) r.verdict = rowVerdict(r);

const mb = (b) => (b / 1048576).toFixed(1).padStart(7);
// Every backend that could not measure a shape, gathered from the rows themselves so it covers all
// three ways a row can fail to run (no backend, a build that failed, a run that failed).
const skippedBackendsByShape = new Map();
for (const r of rows) if (r.error) {
  if (!skippedBackendsByShape.has(r.shape)) skippedBackendsByShape.set(r.shape, []);
  skippedBackendsByShape.get(r.shape).push(r.backend);
}
if (json) {
  console.log(JSON.stringify({ n, threshold, rows }, null, 2));
} else {
  console.log(`leak check: peak RSS at n=${n} and n=${n * 2}, difference per iteration`);
  console.log(`bar: the exact counter asserts EQUALITY - the same [blocks, bytes] at n and 2n - and has no bar to move;`);
  console.log(`     it judges every llvm row; peak RSS ${threshold} B/iteration is printed beside it as a witness and judges nothing;`);
  console.log(`     a shape declared leak or retained must stay above its floor, or this tool exits 1;`);
  console.log(`     node-hosted rows are node's peak RSS, an upper bound, and never pass or fail`);
  console.log(`shapes (${TABLE.length}${onlyRows.length ? ` of ${SHAPES.length}` : ''}):`);
  for (const s of TABLE) console.log(`  ${s.shape.padEnd(14)} ${s.what}`);
  console.log('');
  console.log('backend      shape          expect         n      live  load  instrument        peak(n)  peak(2n)  RSS B/it  blocks/it  B/it  allocs/it  result');
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${String(r.rowN ?? '').padStart(8)} ${''.padStart(9)} ${''.padStart(5)} ${'none'.padEnd(17)} ${''.padStart(7)}  ${''.padStart(8)}  ${''.padStart(8)}  ${''.padStart(9)} ${''.padStart(6)} ${''.padStart(10)}  SKIPPED: ${r.error}`);
      continue;
    }
    // Only the native backend measures the program's own allocator; on node the number belongs to
    // node's heap, which grows lazily and is collected later, so it is an upper bound and never a
    // pass or a failure. The exact wasm figure is tests/wasm_leak.test.js, which reads the wasm heap.
    const result = r.verdict;
    // THE VERDICT IS KEPT ON THE ROW, because the summary counts are derived from it below. Before
    // this, the counts were computed from separate field tests and the verdict from judge(), so the
    // two could disagree - and did: a run that printed CEILING BREACHED ended "0 program red",
    // because the red counter only knew about caps and freed rows. A count that does not read the
    // verdict is a second opinion about the same row, and the summary is what CI looks at.
    r.verdict = result;
    const ex = (v) => (v === null || v === undefined ? '       n/a' : v.toFixed(2).padStart(10));
    const live = typeof r.exactLive === 'number' ? String(r.exactLive) : '-';
    const load = typeof r.exactLoad === 'number' ? r.exactLoad.toFixed(3) : '-';
    // WHICH BACKENDS THE FIGURE CAME FROM, attached to the figure. A row measured on two backends of
    // four and a row measured on all four printed the same number, so a reader could not tell a
    // 2-of-4 measurement from a 4-of-4 one. The line names its own backend; this names the ones that
    // did NOT measure the same shape, where the figure is.
    const missOn = (skippedBackendsByShape.get(r.shape) || []).filter((b) => b !== r.backend);
    const onNote = missOn.length ? ` [measured on ${r.backend}; ${missOn.join(', ')} skipped]` : '';
    // THE EXEMPTION ON THE ROW'S OWN LINE, where a reader looks. A row that declares no answer used
    // to look exactly like a row whose declaration was simply forgotten; now the five echo-only rows
    // say so beside their verdict, and the reason is the table's own field rather than a note here.
    const answerNote = r.answerNone ? `  [no declared answer: ${r.answerNone}]` : '';
    console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${String(r.rowN ?? '').padStart(8)} ${live.padStart(9)} ${load.padStart(5)} ${String(r.instrument).padEnd(17)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${r.perIter.toFixed(1).padStart(8)}  ${ex(r.blocksPer)} ${ex(r.bytesPer)} ${ex(r.allocsPer)}  ${result}${answerNote}${onNote}`);
  }
}
// THE SUBSET ANNOUNCES ITSELF, after the table and before any verdict count, so a partial run cannot
// be read as a clean one.
if (onlyRows.length && !json) {
  const excluded = SHAPES.map((s) => s.shape).filter((x) => !onlyRows.includes(x));
  console.log(`PARTIAL RUN: ${TABLE.length} of ${SHAPES.length} rows, ${excluded.length} NOT MEASURED (${excluded.join(', ')}). The counts below judge only the rows above.`);
  // ROWS ARE NOT BACKENDS. The line above counts rows; this one counts what each backend actually
  // measured, because "2 of 4 rows" and "2 of 4 backends" are different facts and only one of them
  // says whether a figure on this page covers the backends a reader assumes it covers.
  const perBackend = BACKENDS.map((b) => {
    const all = rows.filter((r) => r.backend === b.name).length;
    const ran = rows.filter((r) => r.backend === b.name && !r.error).length;
    return `${b.name} ${ran}/${all}`;
  });
  console.log(`BACKENDS: ${perBackend.join(', ')} rows measured - a figure above is a measurement on the backend named in its own line.`);
}
const native = rows.filter((r) => !r.error && r.backend === 'llvm');
// One row belongs to one bucket: a declared-leak row that falls under its floor is counted as
// vacuous, not as both vacuous and a program red.
// A ROW OVER THE TOTAL IT DECLARES IS RED, WHATEVER ITS KIND. The kind used to decide whether the cap
// was judged at all, which left a freed row's cap declared, measured and never compared; and a row
// whose total was not read at all is not a pass either, because a cap nobody measured is a
// declaration, not a check.
const overCap = (r) => typeof r.capBytes === 'number'
  && (typeof r.boundedBytes !== 'number' || r.boundedBytes > r.capBytes);
// programRed is computed below, from the verdicts, once every bucket exists.
// A freed row whose exact pair is zero and whose peak RSS still grew is NOT a second verdict: peak
// RSS is not the instrument for an llvm row, and turning it into one would give a row two judges.
// It is printed as a note, because it is the only visible sign that the counter may have stopped
// interposing - and the declared-leak rows are the real check for that, since a counter that
// measures nothing reports zero for them too and they fall under their floors.
const instrumentRed = [];
// THE RATIO, not the zero. A row reading 3.10 B against peak RSS's 94 B is not a row where the
// counter read flat - it is a row where the two instruments disagree about the magnitude, which is
// the same defect as disagreeing about the direction and is invisible to a "read flat" rule. Ten is
// the line because a shape's own counted bytes should account for most of the process's growth; an
// order of magnitude between them is the two instruments describing different programs.
const WITNESS_RATIO = 10;
const rssWitness = native.filter((r) => !r.exactErr && typeof r.bytesPer === 'number' && typeof r.perIter === 'number'
  && r.perIter > WITNESS_RATIO * Math.max(r.bytesPer, 0) && r.perIter > threshold);
// The other direction of vacuity: a shape declared to leak (or to retain) that stopped showing its
// number. Without this, the fixture can quietly stop exercising what it was written for and every
// line still reads green.
// A DECLARED LEAK THAT STOPPED LEAKING has two verdict strings from judge() - "LEAK MISSING (under
// its N floor)" for a leak row and "RETENTION LOST" for a retained one - plus the VACUOUS line this
// file prints for the same fact. All three are one bucket: the row is not red, it is a fact to look
// at, and it is named on its own line below.
const VACUOUS_VERDICT = /^(VACUOUS|LEAK MISSING|RETENTION LOST)/;
const vacuous = native.filter((r) => typeof r.verdict === 'string' && VACUOUS_VERDICT.test(r.verdict));
// A row that did not run is neither a leak nor a clean shape: it is a fixture that stopped
// exercising anything, and it is the one failure mode that looks exactly like a fix.
const didNotRun = native.filter((r) => !r.exactErr && (r.ran === false
  || (r.expect === 'leak' && r.kind !== 'bounded' && r.baselineBlocks !== null && r.baselineBlocks < (r.rowN || n) * 0.5)));
// A row this gate could not measure is not a green: a missing toolchain, a broken build or a
// missing fixture all read as "nothing to report" otherwise, which is how a gate measures nothing
// and still passes. Node-hosted rows are exempt only because they are never judged.
// A SKIP IS A SKIP ON EVERY BACKEND. This counted llvm rows only, so a table that printed two
// SKIPPED lines for js and wasm ended with "0 skipped" underneath them: the count measuring nothing,
// in the one line a reader takes as the whole table's verdict. Every row the table printed as SKIPPED
// is counted here and NAMED, and the summary states how many rows were actually measured, because a
// summary is a claim about the rows above it and nothing else.
const skipped = rows.filter((r) => r.error);
// The exit code keeps the meaning it had: a row that could not run on the backend this tool judges
// (llvm) fails the run. A js or wasm row that could not run is COUNTED and NAMED above and does not
// set the code, because those two backends are measured for their numbers and gated elsewhere.
const skippedFatal = skipped.filter((r) => r.backend === 'llvm');
const skippedNote = skipped.length ? ` (${skipped.map((r) => `${r.backend}/${r.shape}`).join(', ')})` : '';
const measuredRows = rows.length - skipped.length;
// A row the counter refused to measure is neither a red nor a green: it is a run that proved
// nothing, and it must fail. Without this bucket a saturated row on a declared-leak row fell through
// every other filter and the tool exited 0 on a number it had already called void.
const refused = rows.filter((r) => r.backend === 'llvm' && !r.error && r.exactErr);
// ONE DERIVATION, AND THE VERDICT IS THE SOURCE. A row is green only if its verdict says so; it is
// vacuous only if the verdict says VACUOUS; refused and did-not-run keep their own buckets because
// they are runs that proved nothing. Everything else is red - a ceiling breach, a cap over its
// total, a freed row that is not zero, a wrong answer, a row this file has no name for. The buckets
// do not suppress each other: a breach and a vacuous row in one run are one of each.
const GREEN_VERDICT = /^(zero\b|bounded, declared|leak, declared|retained, declared|upper bound)/;
// A KNOWN DEFECT IS ACCOUNTED, NOT RED. The row says so itself (knownDefect in the table) and the
// shared judge decides in both directions: reported while the defect is open, a red the moment the
// answer it declares is the answer it prints, because a fix that lands without removing the
// declaration would leave the table claiming a defect that no longer exists.
const KNOWN_DEFECT_VERDICT = /^KNOWN DEFECT/;
const knownDefects = native.filter((r) => KNOWN_DEFECT_VERDICT.test(String(r.verdict || '')));
const accounted = new Set([...vacuous, ...refused, ...didNotRun, ...knownDefects]);
// A ROW WITH NO VERDICT IS NOT A RED ROW. `verdict === undefined` used to fall through this filter
// into programRed, so the JSON path's 61 unjudged rows were reported as 61 program red - a summary
// that described a bug in this file as a tree full of defects. Red now requires a verdict that says
// so, and an unjudged row is the invariant's own case below.
const unjudged = native.filter((r) => typeof r.verdict !== 'string');
const programRed = native.filter((r) => typeof r.verdict === 'string' && !accounted.has(r) && !GREEN_VERDICT.test(r.verdict));
for (const r of rssWitness) {
  const note = `${r.shape}: peak RSS grew ${r.perIter.toFixed(1)} B/iteration against ${r.bytesPer.toFixed(2)} B counted - ${r.bytesPer > 0 ? `more than ${WITNESS_RATIO}x the counted bytes` : `the ratio has no floor when the counted bytes are zero, so the ${threshold} B/iteration bar is the only floor here`}, so the two instruments describe different programs; the counter is the verdict for this row`;
  if (json) console.error(`note: ${note}`); else console.log(`note: ${note}`);
}
// A VACUOUS ROW IS NAMED, ON ITS OWN LINE. The summary said how many and the exit code said
// something was wrong, and neither said WHICH row - so the one fact needed to act on it was the one
// fact withheld, and a run ended with a red it could not name. A gate that fails without naming its
// failure is the same defect class as a green over a tree nothing ran.
for (const r of vacuous) {
  const line = `VACUOUS ${r.shape} on ${r.backend}: ${r.blocksPer.toFixed(2)} blocks/iteration against a floor of ${r.floorBlocks} - the declared leak this row pins stopped leaking (fixture: ${r.src ?? 'the shared leakcheck fixture'})`;
  if (json) console.error(line); else console.log(line);
}
// THE INVARIANT, CHECKED RATHER THAN ASSUMED. Every measured row is in exactly one bucket: red,
// vacuous, refused or did-not-run, and a row in none of them or in two of them means the counts and
// the verdicts have parted company again - which is the defect this commit fixes. A row counted
// twice is suppression (the vacuous row that hid the breach); a row in no bucket is a verdict this
// file has no name for, silently green. The check runs on the rows, not on the counters, so it
// cannot agree with a counter that is wrong.
const counted = new Map();
for (const bucket of [programRed, vacuous, refused, didNotRun, knownDefects]) for (const r of bucket) counted.set(r, (counted.get(r) ?? 0) + 1);
const twiceCounted = [...counted].filter(([, c]) => c > 1).map(([r]) => `${r.backend}/${r.shape}`);
// A green verdict is the fifth category and not a bucket: those rows are the passes, and they are
// counted here so "in no bucket" means a row this file has no name for rather than every clean row.
const greenRows = native.filter((r) => typeof r.verdict === 'string' && GREEN_VERDICT.test(r.verdict));
const inNoBucket = native.filter((r) => !counted.has(r) && !greenRows.includes(r)).map((r) => `${r.backend}/${r.shape} (verdict: ${r.verdict ?? 'none'})`);
// THE ZERO-BUCKET CASE, NAMED. The invariant above catches a row in two buckets; this catches a row
// with no verdict at all, which is the hole that let the JSON path report 61 red rows: the row was
// in a bucket, so nothing was "in none", and the bucket it was in was the wrong one. A row this file
// never judged is not evidence about the tree, so the run is an instrument failure, not a red.
if (unjudged.length) {
  const line = `INSTRUMENT FAILURE: ${unjudged.length} row(s) carry no verdict (${unjudged.map((r) => `${r.backend}/${r.shape}`).join(', ')}) - a row that was never judged is not a defect in the tree, so no summary is printed`;
  if (json) console.error(line); else { console.log(''); console.log(line); }
  process.exit(2);
}
if (twiceCounted.length || inNoBucket.length) {
  const line = `INSTRUMENT FAILURE: ${twiceCounted.length} row(s) counted in two buckets (${twiceCounted.join(', ') || 'none'}) and ${inNoBucket.length} row(s) in none (${inNoBucket.join(', ') || 'none'}) - the summary below would not describe the rows, so it is not printed`;
  if (json) console.error(line); else { console.log(''); console.log(line); }
  process.exit(2);
}
const summary = `${programRed.length} program red, ${vacuous.length} vacuous (a declared leak stopped leaking, or a row did not run), ${refused.length} refused by the counter, ${didNotRun.length} did not run, ${skipped.length} skipped${skippedNote} - ${measuredRows} of ${rows.length} rows measured${knownDefects.length ? `, ${knownDefects.length} known defect declared (${knownDefects.map((r) => `${r.shape} -> ${r.knownDefect.row}`).join(', ')})` : ''}`;
if (json) console.error(`summary: ${summary}`);
else { console.log(''); console.log(`summary: ${summary}`); }
process.exit(programRed.length || vacuous.length || refused.length || didNotRun.length || skippedFatal.length ? 1 : 0);

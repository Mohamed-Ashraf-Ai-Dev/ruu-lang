#!/usr/bin/env node
// A NUMBER FROM A RUN THAT RAN, OR NO NUMBER.
//
//   node tools/leak/measured.mjs tests/enum-box-free/enum_local_loop.ruu --n 2000 --expect-acc 1999000
//
// Every block count in this directory is a claim about a program that executed. Three things can
// make that claim false and all three look identical in a total: the fixture did not build, the
// binary exited non-zero before reaching the loop, or it exited 0 without printing its result line.
// (On 15 Dec a fixture built without --cap=args exited 1 at `os::args needs the capability` before
// the loop body, and the counter's startup allocation - 1 block / 288 B - was reported as a flat
// row. The exit status was the evidence and nobody read it.)
//
// So this refuses, and it says WHICH of the three it was, because those are three different
// mistakes and the message is the only thing the next person sees:
//
//   DID NOT BUILD      the compiler failed; the first lines of its output are printed
//   EXITED NON-ZERO    the binary ran and stopped; exit status and the last lines are printed
//   NO RESULT LINE     exit 0 but the expected `acc <n>` line is missing (a silent early return,
//                      or a fixture whose print never runs)
//
// It also prints how many lines the run produced and how many it read. An instrument that reports
// five lines and is read for three is the same defect one level up: a truncated read looks exactly
// like an absence, so the count is printed rather than left to the reader.
//
// What this cannot tell you: whether the number is right for the shape, whether the block was the
// right one to free (dfree.c), or anything about blocks outside mtrack_live's reach
// (tools/leak/README.md lists those).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

const argv = process.argv.slice(2);
const VALUED = new Set(['--n', '--expect-acc', '--preload', '--backend', '--env']);
const file = argv.find((a, i) => !a.startsWith('--') && !VALUED.has(argv[i - 1]));
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const capFlags = argv.filter((a) => a === '--cap' || a.startsWith('--cap=') || /^--cap$/.test(a));
const n = opt('n');
const expectAcc = opt('expect-acc');
const backend = opt('backend') ?? 'llvm';
const preloadArg = opt('preload');
const envPairs = (opt('env') ?? 'MALLOC_CHECK_=3 MALLOC_PERTURB_=170').split(/\s+/).filter(Boolean);

const usage = 'usage: measured.mjs <fixture.ruu> --n <count> [--expect-acc <value>] [--cap=args] [--backend llvm] [--preload <shim.so>] [--env "K=V K=V"]';
if (!file || !n) { console.error(usage); process.exit(2); }

// The counter: a shim given with --preload, else built from this directory's source into a temp dir.
// Building it here rather than reusing a stray .so is deliberate - a number must name the shim that
// produced it, and a shim of unknown age is how two harnesses disagree by six bytes.
let preload = preloadArg;
if (!preload) {
  const src = join(here, 'mtrack_live.c');
  if (!existsSync(src)) { console.error(`REFUSED: no --preload given and ${src} is missing`); process.exit(2); }
  const dir = mkdtempSync(join(tmpdir(), 'measured-'));
  preload = join(dir, 'mtrack_live.so');
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', preload, src, '-ldl'], { encoding: 'utf8' });
  if (cc.status !== 0) { console.error(`REFUSED: the counter did not build\n${cc.stderr || cc.stdout}`); process.exit(2); }
}
if (!existsSync(preload)) { console.error(`REFUSED: --preload ${preload} does not exist`); process.exit(2); }

// 1. BUILD.
const out = mkdtempSync(join(tmpdir(), 'measured-bin-'));
const buildArgs = [join(root, 'bin', 'ruu.js'), 'build', ...capFlags, file, `--backend=${backend}`, `--out=${out}`];
const build = spawnSync(process.execPath, buildArgs, { encoding: 'utf8', cwd: root });
const buildLines = `${build.stdout ?? ''}${build.stderr ?? ''}`.split('\n').filter(Boolean);
if (build.status !== 0) {
  console.error('DID NOT BUILD - no number is recorded');
  console.error(`  ${process.execPath} ${buildArgs.join(' ')}`);
  console.error(`  exit ${build.status}; ${buildLines.length} lines of output, all of them read:`);
  for (const l of buildLines.slice(0, 8)) console.error(`  | ${l}`);
  process.exit(1);
}

// 2. RUN.
const bin = join(out, 'program');
const runArgs = [String(n)];
const env = { ...process.env, LD_PRELOAD: preload };
for (const pair of envPairs) { const [k, v] = pair.split('='); env[k] = v; }
const r = spawnSync(bin, runArgs, { encoding: 'utf8', env });
const runLine = `LD_PRELOAD=${preload} ${envPairs.join(' ')} ${bin} ${runArgs.join(' ')}`;
const allLines = `${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').filter((l) => l.length > 0);
const produced = allLines.length;

if (r.status !== 0) {
  console.error('EXITED NON-ZERO - no number is recorded');
  console.error(`  ${runLine}`);
  console.error(`  exit ${r.status}; ${produced} lines of output, all of them read:`);
  for (const l of allLines.slice(-8)) console.error(`  | ${l}`);
  console.error('  A refusal is not a measurement: if this is `os::args needs the capability`, rebuild with --cap=args.');
  process.exit(1);
}

// 3. THE RESULT LINE. The fixture's own output is the read-back: a count proves a block was freed
// and says nothing about whether the value survived, so the program's answer is checked before the
// block count is looked at.
const accLine = allLines.find((l) => /^acc\b/.test(l));
if (!accLine) {
  console.error('EXITED 0 WITH NO RESULT LINE - no number is recorded');
  console.error(`  ${runArgs.join(' ')} printed ${produced} lines and none of them starts with "acc"`);
  for (const l of allLines) console.error(`  | ${l}`);
  process.exit(1);
}
if (expectAcc !== undefined && accLine.trim() !== `acc ${expectAcc}`) {
  console.error(`WRONG RESULT LINE - no number is recorded: printed "${accLine.trim()}", expected "acc ${expectAcc}"`);
  process.exit(1);
}

// 4. THE COUNTER. A run with no LIVE line means the shim did not load, which is another way to
// report "flat" about a program nobody measured.
const liveLine = allLines.find((l) => /^LIVE total=/.test(l));
if (!liveLine) {
  console.error('NO LIVE LINE - the counter did not load; no number is recorded');
  for (const l of allLines) console.error(`  | ${l}`);
  process.exit(1);
}
const m = liveLine.match(/^LIVE total=(\d+) bytes=(\d+)/);

console.log(`ok: ${file} n=${n} ${accLine.trim()} ${liveLine.trim()}`);
console.log(`  lines produced=${produced} read=${produced} (equal by construction; a smaller read count is a truncation)`);
console.log(`  build: ${process.execPath} ${buildArgs.join(' ')}`);
console.log(`  run:   ${runLine}`);
console.log(`  blocks=${m[1]} bytes=${m[2]}`);

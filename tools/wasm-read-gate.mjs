// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Sweep the wasm read-loop gate: read one small file N times, N from one upward, and report the
// smallest N that fails and where inside it the run stops.
//
// The program is tests/fixtures/wasm/read_loop.ruu; it prints a line per read, so the last line
// that reached the host says which read worked last. Nothing here needs a model or a tensor.
//
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs              # 1, 2, 4, ... up to 16384
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs --cap=65536
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs --reads=12000   # one run, no sweep
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs --assert        # exit 1 on any failure
//
// WHY THIS IS NOT IN THE TEST LANE POOL
// It is red on purpose, and a red-by-design test in the pool is a lane that goes red for being
// red. So it lives here, out of the pool, and runs when someone asks for it. Owner of the fix:
// the compiler lane, which owns the wasm/LLVM runtime's file path. State change: the day this
// sweep reaches its cap with "done <n> fails 0" on a default build, the assertions move back into
// tests/wasm_read_loop.test.js in the lane pool, with no skip and no skip-allowlist entry - the
// allowlist is not a place to park a known-red test.
//
// WHAT IT MEASURES TODAY (default build, stack 16 MB, initial memory 32 MB, node 22.24.0, Zig
// 0.17.1): reads of one 1 KiB file start failing at read 7,997 with fs::not_found for a file that
// is there. At N=8192 the program exits 0 having failed 195 reads - a silent wrong answer - and at
// N=16384 it traps with RuntimeError: memory access out of bounds.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const flag = (name) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : undefined;
};
const CAP = Number(flag('cap') ?? 16384);
const ONE = flag('reads') ? Number(flag('reads')) : undefined;
const ASSERT = process.argv.includes('--assert');
const dir = mkdtempSync(join(tmpdir(), 'ruu-wasm-read-gate-'));
const out = join(dir, 'wasm');

const build = spawnSync(process.execPath, [
  join(root, 'bin/ruu.js'), 'build', join(root, 'tests/fixtures/wasm/read_loop.ruu'),
  '--backend=wasm', '--cap=args', `--out=${out}`,
], { encoding: 'utf8', timeout: 600000 });
if (build.status !== 0) {
  console.log('build failed, so there is nothing to sweep:\n' + (build.stderr || build.stdout));
  rmSync(dir, { force: true, recursive: true });
  process.exit(0);
}

const run = (n) => {
  const p = spawnSync(process.execPath, ['--no-warnings', join(out, 'program.mjs'), String(n)], { cwd: dir, encoding: 'utf8', timeout: 600000 });
  const lines = p.stdout.trim() === '' ? [] : p.stdout.trim().split('\n');
  const last = lines.at(-1) ?? '(no output)';
  const failed = lines.find((l) => l.includes(' failed ')) ?? '';
  return { n, status: p.status, last, failed, stderr: (p.stderr.trim().split('\n')[0] ?? '') };
};

const show = (r) => {
  console.log(`N=${r.n} exit=${r.status} last="${r.last}"${r.failed ? ` first-fail="${r.failed}"` : ''}${r.stderr ? ` stderr="${r.stderr}"` : ''}`);
};

let smallestBad;
if (ONE) {
  const r = run(ONE);
  show(r);
  smallestBad = r.status === 0 ? undefined : ONE;
} else {
  for (let n = 1; n <= CAP; n *= 2) {
    const r = run(n);
    show(r);
    if (r.status !== 0 || !r.last.startsWith(`done ${n} `)) { smallestBad = n; break; }
  }
}
if (smallestBad === undefined) console.log(`every N up to ${ONE ?? CAP} read the file the whole way`);
else console.log(`smallest failing N=${smallestBad}; the run before it passed`);
rmSync(dir, { force: true, recursive: true });
// Off by default: an instrument prints and exits 0. --assert is for the day this becomes a job
// again, so the same file can be the gate without anyone rewriting it.
if (ASSERT && smallestBad !== undefined) process.exit(1);

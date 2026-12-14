// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Sweep the wasm read-loop gate: read one small file N times, N from one upward, and report the
// smallest N that fails and where inside it the run stops.
//
// The program is tests/fixtures/wasm/read_loop.ruu; it prints a line per read, so the last line
// that reached the host says which read worked last. Nothing here needs a model or a tensor.
//
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs            # 1, 2, 4, ... up to 16384
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs --cap=65536
//   RUU_ZIG=/path/to/zig node tools/wasm-read-gate.mjs --reads=12000   # one run, no sweep
//
// It is an instrument, not a gate: it prints what each run did and exits 0 either way, so a red
// result reads as evidence rather than as a broken test.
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

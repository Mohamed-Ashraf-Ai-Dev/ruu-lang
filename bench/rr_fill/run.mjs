// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The rounded-rect fill, once in the graphics kit and once in C, on one host with one
// shape: 66x66 r33 at (10,10) on a 1080x2400 canvas, 2000 draws. Both programs dump the
// frame as a binary PPM; the two files must be byte-identical before either time is
// reported, and a mismatch exits non-zero instead of printing a number.
//
//   node bench/rr_fill/run.mjs            build both, compare, time, print a table
//
// The Ruu side is built with the compiler's own release flags (-O2 on program.ll), the C
// side with zig cc -O2, and the framebuffer shim with zig cc -O2 -mcpu=baseline, which is
// the recipe tests/_shim.js uses. Nothing here is quoted without the pixel hash beside it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(tmpdir(), `ruu-rr-fill-${process.pid}`);
mkdirSync(out, { recursive: true });

let zig = process.env.RUU_ZIG;
if (!zig) { try { zig = llvmInternals.findZig(); } catch { zig = null; } }
if (!zig) {
  console.error('rr_fill: no zig cc on this machine (set RUU_ZIG, or see docs/BACKENDS.md); nothing measured');
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    console.error(`rr_fill: ${cmd} ${args.join(' ')} exited ${r.status}\n${r.stdout ?? ''}${r.stderr ?? ''}`);
    process.exit(1);
  }
  return r.stdout ?? '';
}

// The shim and the dump helper, both at -O2.
run(zig, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb', 'shim_env.c'), '-o', join(out, 'shim.o')]);
run('ar', ['rcs', join(out, 'libshimenv.a'), join(out, 'shim.o')]);
run(zig, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'bench', 'rr_fill', 'dump.c'), '-o', join(out, 'dump.o')]);
run('ar', ['rcs', join(out, 'libdump.a'), join(out, 'dump.o')]);

// The C bench.
run(zig, ['cc', '-O2', '-mcpu=baseline', join(root, 'bench', 'rr_fill', 'rr_c.c'), '-o', join(out, 'rr_c'), '-lm']);

// The Ruu bench, through the compiler's own build path.
run(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', join(root, 'bench', 'rr_fill', 'rr.ruu'),
  '--backend=llvm', '--module-root=engine/gpu',
  `--link=${join(out, 'libshimenv.a')}`, `--link=${join(out, 'libdump.a')}`, `--out=${join(out, 'ruu')}`]);

const cOut = run(join(out, 'rr_c'), [], { cwd: out });
const ruuOut = run(join(out, 'ruu', 'program'), [], { cwd: out });

const pick = (text, key) => {
  const m = new RegExp(`BENCH ${key} (-?\\d+)`).exec(text);
  if (!m) { console.error(`rr_fill: ${key} missing from a run's output:\n${text}`); process.exit(1); }
  return Number(m[1]);
};

const ppm = (p) => readFileSync(p);
const a = ppm('/tmp/rr_c.ppm');
const b = ppm('/tmp/rr_ruu.ppm');
const h = (buf) => createHash('sha256').update(buf).digest('hex');
const same = a.length === b.length && a.equals(b);
const rows = [
  ['', 'us/fill', 'ns/px'],
  ['C (zig cc -O2)', pick(cOut, 'rr_fill_us'), pick(cOut, 'rr_fill_ns_per_px')],
  ['Ruu (llvm, -O2)', pick(ruuOut, 'rr_fill_us'), pick(ruuOut, 'rr_fill_ns_per_px')],
];
const w = (i) => Math.max(...rows.map((r) => String(r[i]).length));
console.log(rows.map((r) => `${String(r[0]).padEnd(w(0))}  ${String(r[1]).padStart(w(1))}  ${String(r[2]).padStart(w(2))}`).join('\n'));
console.log(`ratio: ${(pick(ruuOut, 'rr_fill_us') / pick(cOut, 'rr_fill_us')).toFixed(2)}x the C time`);
console.log(`c   ppm sha256 ${h(a)}`);
console.log(`ruu ppm sha256 ${h(b)}`);
if (!same) {
  console.error('rr_fill: the two frames differ; the times above are not comparable and no ratio stands');
  process.exit(1);
}
console.log(`pixels: byte-identical, ${a.length} bytes, 0 differing`);

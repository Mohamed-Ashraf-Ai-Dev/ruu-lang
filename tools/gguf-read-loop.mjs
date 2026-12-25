// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Run the GGML load path's own read loop and report where it stops.
//
//   RUU_GGUF_SAMPLE=/path/model.gguf RUU_ZIG=... node tools/gguf-read-loop.mjs            # wasm
//   ... node tools/gguf-read-loop.mjs --backend=llvm
//
// The program is examples/gguf-load/read-loop.ruu: eight passes of the whole model file in 64
// ranged reads each, every chunk named before it is read. It is an instrument, not a gate: it
// prints what happened and exits 0, or exits 1 with --assert when the loop did not finish.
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
const backend = flag('backend') ?? 'wasm';
const model = process.env.RUU_GGUF_SAMPLE && resolve(process.env.RUU_GGUF_SAMPLE);
const ASSERT = process.argv.includes('--assert');
if (!model) {
  console.log('RUU_GGUF_SAMPLE is not set, so there is no model to read');
  process.exit(ASSERT ? 1 : 0);
}
const dir = mkdtempSync(join(tmpdir(), 'ruu-gguf-read-loop-'));
const out = join(dir, backend);
const build = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(root, 'examples/gguf-load/read-loop.ruu'), `--backend=${backend}`, '--cap=args', `--out=${out}`], { encoding: 'utf8', timeout: 600000 });
if (build.status !== 0) {
  console.log(`build failed for ${backend}:\n${build.stderr || build.stdout}`);
  rmSync(dir, { force: true, recursive: true });
  process.exit(ASSERT ? 1 : 0);
}
const exe = backend === 'llvm' ? join(out, 'program') : process.execPath;
const args = backend === 'llvm' ? [model] : ['--no-warnings', join(out, 'program.mjs'), model];
const p = spawnSync(exe, args, { cwd: dirname(model), encoding: 'utf8', timeout: 600000 });
const lines = p.stdout.trim() === '' ? [] : p.stdout.trim().split('\n');
const last = lines.at(-1) ?? '(no output)';
console.log(`${backend}: exit=${p.status} lines=${lines.length} last="${last}"${p.stderr.trim() ? ` stderr="${p.stderr.trim().split('\n')[0]}"` : ''}`);
rmSync(dir, { force: true, recursive: true });
process.exit(ASSERT && (p.status !== 0 || last !== 'loop done') ? 1 : 0);

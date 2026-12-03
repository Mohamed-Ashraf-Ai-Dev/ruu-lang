// Shared helper for the game library tests: run a .ruu file on the interpreter (the oracle) and
// on js, llvm and wasm builds, and give back stdout, stderr and the exit status of each.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export const ROOT = join(import.meta.dirname, '..');
export const RUU = join(ROOT, 'bin', 'ruu.js');
export const HAVE_ZIG = Boolean(process.env.RUU_ZIG);
export const tmp = () => mkdtempSync(join(tmpdir(), 'ruu-game-'));
export const clean = (d) => rmSync(d, { recursive: true, force: true });

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, cwd: ROOT, ...opts });

export function interp(file) {
  const r = sh(process.execPath, [RUU, 'run', file]);
  return { out: r.stdout, err: r.stderr, status: r.status };
}

// backend is 'js', 'llvm' or 'wasm'; `dir` is a scratch directory.
export function built(file, backend, dir) {
  const out = join(dir, `${backend}-${Math.abs(hash(file))}`);
  const b = sh(process.execPath, [RUU, 'build', `--backend=${backend}`, `--out=${out}`, file]);
  if (b.status !== 0) return { out: '', err: b.stderr, status: b.status, buildFailed: true };
  const r = backend === 'llvm' ? sh(join(out, 'program'), []) : sh(process.execPath, [join(out, 'program.mjs')]);
  return { out: r.stdout, err: r.stderr, status: r.status };
}

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }

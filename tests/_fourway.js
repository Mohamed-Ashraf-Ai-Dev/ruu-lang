// Shared helper for the game library tests: run a .ruu file on the interpreter (the oracle) and
// on js, llvm and wasm builds, and give back stdout, stderr and the exit status of each.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export const ROOT = join(import.meta.dirname, '..');
export const RUU = join(ROOT, 'bin', 'ruu.js');
// A missing toolchain is a red lane, not a skipped one. Twelve files ask this question and then
// skip their llvm and wasm cases when it is false, so a checkout without zig used to report green
// with two thirds of each file never run - including the parity tests that exist to prove the
// native backends. Throwing here fails the file instead. RUU_ALLOW_NO_ZIG=1 is for a machine that
// genuinely cannot have zig; CI never sets it, and tools/skip-gate.mjs fails any skip it did not
// allow.
export const HAVE_ZIG = (() => {
  if (process.env.RUU_ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error(
    'RUU_ZIG is not set, so the llvm and wasm lanes cannot run. A missing toolchain must fail the '
    + 'lane rather than skip it: set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine '
    + 'that cannot have zig.',
  );
})();
export const tmp = () => mkdtempSync(join(tmpdir(), 'ruu-game-'));
export const clean = (d) => rmSync(d, { recursive: true, force: true });

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 180000, cwd: ROOT, ...opts });

// One reader, one rule. A fixture that prints a line starting UNRESOLVED has a case that could not
// reach its claim, and that is a failure wherever the output is read - not only in the gate. The rule
// is stated once, in tools/webharness/fixture-gate.mjs; these helpers apply it so that a test
// asserting `FAILS 0` cannot pass over an UNRESOLVED line that the fixture printed beside it. The
// check throws rather than returning a flag, because a flag is something a test can forget to look
// at, and forgetting is the whole failure mode.
export const refuseUnresolved = (out) => {
  const line = (out.match(/^UNRESOLVED.*$/m) || [])[0];
  if (line) {
    throw new Error(`a case in this fixture could not reach its claim, so the run proves nothing about it:\n  ${line}`);
  }
  return out;
};

export function interp(file) {
  const r = sh(process.execPath, [RUU, 'run', file]);
  return { out: refuseUnresolved(r.stdout), err: r.stderr, status: r.status };
}

// backend is 'js', 'llvm' or 'wasm'; `dir` is a scratch directory.
// `timeout` is the child's limit in ms and defaults to the 180 s every child gets; a test that
// declares a longer limit passes the same number here, or the declaration is a label for a limit
// that does not apply.
export function built(file, backend, dir, timeout = 180000) {
  const out = join(dir, `${backend}-${Math.abs(hash(file))}`);
  const b = sh(process.execPath, [RUU, 'build', `--backend=${backend}`, `--out=${out}`, file], { timeout });
  if (b.status !== 0) return { out: '', err: b.stderr, status: b.status, buildFailed: true };
  const r = backend === 'llvm' ? sh(join(out, 'program'), [], { timeout }) : sh(process.execPath, [join(out, 'program.mjs')], { timeout });
  return { out: refuseUnresolved(r.stdout), err: r.stderr, status: r.status };
}

function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }

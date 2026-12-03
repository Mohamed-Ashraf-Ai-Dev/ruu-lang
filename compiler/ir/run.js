// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The compile-and-run pipeline used by `ruu run`: load -> check -> lower to IR ->
// optimize -> interpret the optimized IR.

import { loadFile, runProgram, CheckFailed } from '../interpreter/interpreter.js';
import { compileIr } from './lower.js';
import { optimize } from './optimize.js';

// Compiles a file to an optimized IR unit. Throws CheckFailed when the program has errors.
export function compileFileToIr(path, { raw = false, roots } = {}) {
  const r = loadFile(path, { roots });
  if (!r.ok) throw new CheckFailed(r.diagnostics);
  const unit = compileIr(r.program, r.env);
  if (raw) return { unit, optimized: null };
  return { unit, optimized: optimize(unit) };
}

export function runIrFile(path, opts = {}) {
  const { optimized } = compileFileToIr(path, { roots: opts.roots });
  return runProgram(optimized.program, optimized.env, opts);
}

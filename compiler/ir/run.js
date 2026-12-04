// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The compile-and-run pipeline used by `ruu run`: load -> check -> lower to IR ->
// optimize -> interpret the optimized IR.

import { loadFile, runProgram, CheckFailed } from '../interpreter/interpreter.js';
import { compileIr } from './lower.js';
import { optimize } from './optimize.js';

// Compiles a file to an optimized IR unit. Throws CheckFailed when the program has errors.
export function compileFileToIr(path, opts = {}) {
  // Every loader option goes through: dropping one here silently changed how imports
  // resolved (moduleRoots and checkImport were lost, so a build ignored the project's
  // declared module roots even though `ruu check` honoured them).
  const r = loadFile(path, opts);
  if (!r.ok) throw new CheckFailed(r.diagnostics);
  const unit = compileIr(r.program, r.env);
  if (opts.raw) return { unit, optimized: null };
  return { unit, optimized: optimize(unit) };
}

export function runIrFile(path, opts = {}) {
  const { optimized } = compileFileToIr(path, opts);
  return runProgram(optimized.program, optimized.env, opts);
}

// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The reference backend: execute the optimized IR in this process.
//
// This is the backend `ruu run` uses. It is honest about what it is - an interpreter
// over the IR, not machine code - and it covers the whole language, which makes it the
// yardstick every other backend is checked against: same program, same output.
//
// `emit` writes the canonical IR listing, which is the artifact that actually defines
// what this backend will execute.

import { printIr } from '../ir/print.js';
import { runProgram } from '../interpreter/interpreter.js';

export default {
  id: 'interpreted',
  target: 'the IR, executed in this process',
  status: 'works',
  summary: 'Interprets the optimized IR. Covers every construct the front end accepts.',
  coverage: ['all IR constructs the checker produces'],
  executable: true,

  available() {
    return { ok: true };
  },

  emit(unit) {
    return {
      backend: this.id,
      files: [{ path: 'program.ir', contents: printIr(unit.program) + '\n' }],
      entry: null,
      note: 'the IR listing is the artifact; this backend runs it in-process',
    };
  },

  run(unit, opts = {}) {
    return runProgram(unit.program, unit.env, opts);
  },
};

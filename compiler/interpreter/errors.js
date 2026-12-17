// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Runtime failure types, kept apart so native library code can throw them without
// importing the interpreter itself.

export class Trap extends Error {
  constructor(kind, message, node, via = null) {
    super(`[${kind}] ${message}`);
    this.kind = kind;
    this.file = node?.file ?? null;
    this.line = node?.line ?? 0;
    this.col = node?.col ?? 0;
    // The call site one frame out. A trap raised inside the standard library points at library
    // code, which the person running the program has never seen; `via` is where their own program
    // reached it, so the report can name both.
    this.via = via && (via.file || via.line) ? { file: via.file ?? null, line: via.line ?? 0, col: via.col ?? 0 } : null;
  }
}

export class CheckFailed extends Error {
  constructor(diagnostics) {
    // A diagnostic carries its own file when it came from an imported module.
    super(diagnostics.filter((d) => d.severity === 'error')
      .map((d) => `${d.file ? `${d.file}:` : ''}${d.line}:${d.col}: ${d.code}: ${d.message}`).join('\n'));
    this.diagnostics = diagnostics;
  }
}

// The program the CLI was asked to run or build has no entry point. That is a property of
// the program, not a failure of the compiler, so it is reported as an ordinary located
// error instead of an internal one.
export class MissingMain extends Error {
  constructor() {
    super("program has no 'main' function");
    this.name = 'MissingMain';
  }
}

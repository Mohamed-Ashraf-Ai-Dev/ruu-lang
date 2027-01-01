// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Errors raised by the backend seam. A backend that cannot handle a construct says so
// with UnsupportedByBackend instead of emitting code that quietly means something else.

export class BackendError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BackendError';
  }
}

export class UnsupportedByBackend extends BackendError {
  constructor(backend, node, why) {
    const at = node && node.line ? ` at ${node.line}:${node.col ?? 1}` : '';
    super(`${backend} cannot compile ${node ? node.type : 'this node'}${at}: ${why}`);
    this.name = 'UnsupportedByBackend';
    this.backend = backend;
    this.nodeType = node ? node.type : null;
    this.line = node ? node.line : null;
    this.col = node ? node.col : null;
  }
}

// A refusal that is about the MACHINE, the FLAGS or the TOOLCHAIN rather than about the program.
//
// THE RULE, so a new refusal does not have to reconstruct it:
//   PROGRAM  - there is a line in the program that asked for the thing, so the message points at it.
//              That is UnsupportedByBackend with a node, and the reader gets line:col.
//   MACHINE  - the thing is a flag, an environment or a toolchain. There is no line to point at, and
//              printing one would be inventing a position. That is this class, and it carries no
//              position BY CONSTRUCTION - not because a caller passed null.
//
// The two used to be indistinguishable: both were UnsupportedByBackend, and a missing zig printed
// "llvm cannot compile this node: zig cc toolchain not found" beside a genuine program refusal. They
// call for opposite actions - fix your environment, or fix your code - so the class is what tells the
// reader which he is looking at, and the position is what tells him where.
export class BackendEnvironmentRefusal extends BackendError {
  constructor(backend, why) {
    super(`${backend} cannot build here: ${why}`);
    this.name = 'BackendEnvironmentRefusal';
    this.backend = backend;
    this.why = why;
    this.line = null;
    this.col = null;
    this.environment = true;
  }
}

// The C a build compiles did not compile - the embedded runtime, and anything spliced into it.
//
// This is not a crash in the compiler and it is not a machine problem: the C compiler said exactly
// what is wrong with a file the reader can edit, and the C compiler's own first error is the message.
// It used to be a plain Error, so the only frame above it was the internal-error handler and the
// reader was told "this is a bug in ruu, not in your program" - which is the opposite of what
// happened, and sends them to report a bug against the language they are trying to extend.
//
// The three refusals are separate because the action is separate:
//   UnsupportedByBackend      fix the line in your program (it carries line:col)
//   BackendEnvironmentRefusal fix the machine, the flag or the toolchain
//   RuntimeBuildError         fix the C the build compiles
// and a failure in ruu's own generated code is none of them: it stays an internal error.
export class RuntimeBuildError extends BackendError {
  constructor(what, firstError, detail = '') {
    super(`${what} does not compile: ${firstError}`);
    this.name = 'RuntimeBuildError';
    this.what = what;
    this.firstError = firstError;
    this.detail = detail;
    this.line = null;
    this.col = null;
  }
}

// A refusal raised by the generated-helper layer (clone, equality, to_string, ...). Those helpers
// are keyed by type and carry no source node, so they say only what is refused; the frame that
// holds the expression which needed the helper converts it to UnsupportedByBackend with that
// expression's position. It stays a BackendError so a refusal nobody converted is still reported
// as a backend refusal rather than as a compiler crash.
export class BackendRefusal extends BackendError {
  constructor(why) {
    super(why);
    this.name = 'BackendRefusal';
    this.why = why;
  }
}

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
    // NO POSITION IN THE MESSAGE. The diagnostic that renders this already prefixes file:line:col, so
    // carrying ` at L:C` here printed the position twice - "/tmp/x.ruu:3:9: error[E-BACKEND]: llvm
    // cannot compile StringLit at 3:9: ..." - and a reader who greps the line the message names finds
    // a line that is already in the prefix. The class still CARRIES line and col for a caller that
    // wants them; it just does not spell them into a sentence the renderer will spell again.
    super(`${backend} cannot compile ${node ? node.type : 'this node'}: ${why}`);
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

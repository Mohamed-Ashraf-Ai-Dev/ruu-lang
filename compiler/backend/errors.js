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

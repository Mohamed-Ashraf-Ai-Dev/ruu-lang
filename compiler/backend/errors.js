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

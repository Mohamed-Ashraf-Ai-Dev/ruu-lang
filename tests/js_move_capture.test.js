// The js backend compiled a `move` closure that assigns to its captured variable and then died
// at run with the host's own error, "Assignment to constant variable.", exit 1, printing
// nothing. The capture was emitted as a JavaScript `const` and the closure wrote it; the other
// three backends run the same program and print 11 then 12, so js was the one that was wrong.
//
// Two things are pinned here. The answers, on all four backends, so the backends cannot drift
// apart on this again - including the shapes that were already correct, a read-only capture and
// a capture of a struct field, because a fix that made those work by widening something else
// would show up here. And containment: a raw host exception must never be the whole of what a
// Ruu user sees, since that is an unhandled backend crash rather than a diagnostic. The
// containment half is a unit test on the runtime's own funnel, because the compiled case no
// longer reaches it: no Ruu program can be written to make the backend throw on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';
import { runMain, calls } from '../compiler/backend/runtime.js';

const dir = tmp();
test.after(() => clean(dir));

const source = (name, text) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, text);
  return file;
};

const BACKENDS = ['js', 'llvm', 'wasm'];

// What a user must never see from generated code: a bare host error, or a host stack frame.
const HOST_ERROR = /Assignment to constant variable|^\s+at\s|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b/m;

const MUTABLE_MOVE = `fn main() {
  var acc: int64 = 10;
  let f = move || { acc += 1; return acc; };
  print(to_string(f()));
  print(to_string(f()));
}
`;

test('js: a move closure may assign to what it captured', () => {
  const file = source('mutable_move', MUTABLE_MOVE);
  const oracle = interp(file);
  assert.equal(oracle.status, 0, oracle.err);
  assert.equal(oracle.out, '11\n12\n');
  for (const backend of BACKENDS) {
    const r = built(file, backend, dir);
    assert.equal(r.buildFailed, undefined, `${backend} failed to build: ${r.err}`);
    assert.equal(r.status, 0, `${backend} exited ${r.status}: ${r.err}`);
    assert.equal(r.out, oracle.out, `${backend} printed ${JSON.stringify(r.out)}`);
    assert.equal(r.err, '', `${backend} wrote to stderr: ${r.err}`);
    assert.doesNotMatch(`${r.out}${r.err}`, HOST_ERROR, `${backend} surfaced a host error`);
  }
});

test('js: a move closure that only reads its capture still prints 10', () => {
  const file = source('read_only_move', `fn main() {
  var acc: int64 = 10;
  let f = move || { return acc; };
  print(to_string(f()));
}
`);
  const oracle = interp(file);
  assert.equal(oracle.status, 0, oracle.err);
  assert.equal(oracle.out, '10\n');
  for (const backend of BACKENDS) {
    const r = built(file, backend, dir);
    assert.equal(r.buildFailed, undefined, `${backend} failed to build: ${r.err}`);
    assert.equal(r.out, oracle.out, `${backend} printed ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(`${r.out}${r.err}`, HOST_ERROR, `${backend} surfaced a host error`);
  }
});

test('js: a move closure may assign a field of what it captured', () => {
  const file = source('move_field', `struct C { n: int64 }
fn main() {
  var c = C { n: 1 };
  let f = move || { c.n += 1; return c.n; };
  print(to_string(f()));
  print(to_string(f()));
}
`);
  const oracle = interp(file);
  assert.equal(oracle.status, 0, oracle.err);
  assert.equal(oracle.out, '2\n3\n');
  for (const backend of BACKENDS) {
    const r = built(file, backend, dir);
    assert.equal(r.buildFailed, undefined, `${backend} failed to build: ${r.err}`);
    assert.equal(r.out, oracle.out, `${backend} printed ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(`${r.out}${r.err}`, HOST_ERROR, `${backend} surfaced a host error`);
  }
});

test('js: a closure inside a move closure may assign the outer capture', () => {
  const file = source('nested_move', `fn main() {
  var acc: int64 = 10;
  let f = move || { let g = || { acc += 1; return acc; }; return g(); };
  print(to_string(f()));
  print(to_string(f()));
}
`);
  const oracle = interp(file);
  assert.equal(oracle.status, 0, oracle.err);
  assert.equal(oracle.out, '11\n12\n');
  for (const backend of BACKENDS) {
    const r = built(file, backend, dir);
    assert.equal(r.buildFailed, undefined, `${backend} failed to build: ${r.err}`);
    assert.equal(r.out, oracle.out, `${backend} printed ${JSON.stringify(r.out)}`);
    assert.doesNotMatch(`${r.out}${r.err}`, HOST_ERROR, `${backend} surfaced a host error`);
  }
});

test('js runtime: an unexpected host error is reported as a located runtime error', () => {
  const lines = [];
  let code = null;
  const before = globalThis.ruuHost;
  const last = calls.last;
  globalThis.ruuHost = { err: (t) => lines.push(t), exit: (c) => { code = c; } };
  calls.last = { line: 3, col: 16, file: 'boom.ruu' };
  try {
    runMain(() => { throw new TypeError('Assignment to constant variable.'); });
  } finally {
    calls.last = last;
    globalThis.ruuHost = before;
  }
  const text = lines.join('');
  assert.equal(code, 1, 'the process must still fail');
  assert.match(text, /boom\.ruu:3:16: runtime error \[backend\] /, `no located diagnostic: ${text}`);
  assert.doesNotMatch(text, /^\s+at\s/m, `a host stack frame reached the user: ${text}`);
  assert.doesNotMatch(text, /^Assignment to constant variable\.$/m, `a bare host error reached the user: ${text}`);
});

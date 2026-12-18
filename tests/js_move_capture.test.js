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
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { interp, built, tmp, clean } from './_fourway.js';
import { runMain, calls } from '../compiler/backend/runtime.js';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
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

// THE DECISION THE FIX MAKES, PINNED SEPARATELY FROM ITS BEHAVIOUR. The row ruled a
// per-capture declaration rather than a blanket `let`, because a blanket `let` would run the
// same programs and quietly give up the guarantee that a capture the body never assigns cannot
// be assigned. Every behavioural test above passes under a blanket `let`, so the decision needs
// a test of its own: the emitted JavaScript is read, and the keyword is the assertion. This is
// the case that goes red if somebody simplifies the fix back to one keyword.
test('js: the capture is let only where the body writes it, const everywhere else', () => {
  const readOnly = source('ro_decl', `fn main() {
  var base: int64 = 10;
  let f = move || { return base + 1; };
  print(to_string(f()));
}
`);
  const written = source('wr_decl', `fn main() {
  var base: int64 = 10;
  let f = move || { base += 1; return base; };
  print(to_string(f()));
}
`);
  // Built here rather than through the shared helper: this test reads the generated
  // JavaScript, so it needs the artifact path, and the helper returns results, not paths.
  const emitted = (file, name) => {
    const out = join(dir, `${name}-js`);
    const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', '--backend=js', `--out=${out}`, file], { encoding: 'utf8' });
    assert.equal(b.status, 0, `js failed to build ${name}: ${b.stderr}`);
    const js = readFileSync(join(out, 'program.mjs'), 'utf8');
    const decl = js.match(/^\s*(const|let) (\$v_cap_\w+) = R\.clone\(/m);
    assert.ok(decl, `no capture declaration in the generated program for ${name}`);
    return decl[1];
  };
  assert.equal(emitted(readOnly, 'ro_decl'), 'const', 'a capture the body only reads must stay const');
  assert.equal(emitted(written, 'wr_decl'), 'let', 'a capture the body assigns must be let');
});

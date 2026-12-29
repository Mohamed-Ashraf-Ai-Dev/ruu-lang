// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The unknown-name suggestion has to reach past one module. A beginner writes `thread::spawn`
// and the thread functions live in `concurrent`; `fs::read_to_string` is a Rust habit and
// `fs::read_text` is the function here. Both used to answer with the bare name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';

const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
const message = (src) => errs(src)[0]?.message ?? '';

test('a name that lives in another module is answered with that whole path', () => {
  const m = message('fn main() { let t = thread::spawn(0); }');
  assert.match(m, /unknown name 'thread::spawn'/);
  assert.match(m, /'concurrent::spawn_int64'/);
});

test('a Rust name for a filesystem function reaches the one that exists', () => {
  const m = message('fn main() { let s = fs::read_to_string("notes.txt"); }');
  assert.match(m, /unknown name 'fs::read_to_string'/);
  assert.match(m, /'fs::read_text'/);
});

test('a typo inside a real module still answers from that module first', () => {
  const m = message('fn main() { let d = json::parse("1"); let n = json::gett(d, "a"); }');
  assert.match(m, /'json::get'/);
  assert.doesNotMatch(m, /'fs::|'string::|'concurrent::/, 'and does not drag in other modules');
});

test('the closest name in a real module comes first', () => {
  assert.match(message('fn main() { print(string::upper("a")); }'),
    /did you mean 'string::to_upper'/);
});

test('an enum variant is not mistaken for a module member', () => {
  const m = message('enum E { A, B, C } fn main() { let e = E::Z; }');
  assert.match(m, /'A', 'B'/);
  assert.doesNotMatch(m, /::/, 'no standard-library path is offered for a variant');
});

test('a name nothing is close to gets no suggestion at all', () => {
  assert.equal(message('fn main() { print(math::zzzzzz(1)); }'), "unknown name 'math::zzzzzz'");
  assert.equal(message('fn main() { print(zzzz::qqqq(1)); }'), "unknown name 'zzzz::qqqq'");
});

test('a brace inside a string says how to write a literal brace', () => {
  // The parser raises this before there is a diagnostic list, so read the error itself.
  let thrown;
  try { checkSource('fn main() { let d = "{\\"name\\": \\"ruu\\"}"; }'); } catch (e) { thrown = e; }
  assert.ok(thrown, 'the brace is refused');
  assert.match(thrown.message, /in this interpolation/);
  assert.match(thrown.message, /write '\{\{' for a literal '\{'/);
});

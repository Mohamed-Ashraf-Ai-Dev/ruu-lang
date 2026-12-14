// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The proof for tests/_gfx_copies_parser.js, which tests/gfx_copies.test.js uses to compare the
// four copies of the drawing code.
//
// Each case is a file whose function bodies are known exactly, so the assertion is on the text that
// comes back rather than on "the guard is green".
//
// WHICH CASE BITES WHICH PARSER, measured rather than assumed. On the parser this file replaced -
// which ran a body to the NEXT `fn` line and counted no braces - case 1 fails (the comment between
// two functions came back as part of the first) and cases 2, 3 and 4 pass, because a reader that
// never counts braces cannot be fooled by one. The guard itself went 2 pass / 2 fail on that
// parser, which is the symptom this file exists for. Cases 2 and 3 are the hazards the REPLACEMENT
// introduces by counting braces: they pass now and would fail on a brace counter that forgot to
// strip string literals or line comments first. Case 4 keeps a one-line function from being
// swallowed, which both readers had to get right. Case 5 is the real drawing code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { functions } from './_gfx_copies_parser.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-copies-parser-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function read(name, text) {
  const p = join(dir, name);
  writeFileSync(p, text);
  return functions(p);
}

test('a body stops at its closing brace, not at the next function', () => {
  const f = read('gap.ruu', [
    'pub fn first(c: &Canvas) -> int32 {',
    '  return 1;',
    '}',
    '',
    '// A comment that belongs to nobody, the shape the seam copy carries.',
    '// Two lines of it.',
    '',
    'pub fn second() -> int32 {',
    '  return 2;',
    '}',
    '',
  ].join('\n'));
  assert.equal(f.get('first'), ['pub fn first(c: &Canvas) -> int32 {', '  return 1;', '}'].join('\n'),
    'the comment between the two functions is not part of the first one');
  assert.equal(f.get('second'), ['pub fn second() -> int32 {', '  return 2;', '}'].join('\n'));
});

test('a brace inside a string does not move the closing brace', () => {
  const f = read('string.ruu', [
    'fn say(name: string) {',
    '  print("hello {name} and {name}");',
    '  print("{a} } {b");',
    '}',
    '',
    'fn after() -> int32 {',
    '  return 3;',
    '}',
    '',
  ].join('\n'));
  assert.equal(f.get('say').split('\n').length, 4, 'three lines of body and the closing brace');
  assert.equal(f.get('after'), ['fn after() -> int32 {', '  return 3;', '}'].join('\n'));
});

test('a brace inside a line comment does not close the function', () => {
  const f = read('comment.ruu', [
    'fn f(c: &mut Canvas) {',
    '  // a stray } in a comment, and a { too',
    '  if c.w > 0 { c.w = 0; }',
    '}',
    '',
    'fn g() -> int32 {',
    '  return 4;',
    '}',
    '',
  ].join('\n'));
  assert.equal(f.get('f'), [
    'fn f(c: &mut Canvas) {',
    '  // a stray } in a comment, and a { too',
    '  if c.w > 0 { c.w = 0; }',
    '}',
  ].join('\n'));
  assert.ok(f.has('g'), 'g is its own function');
});

test('a one-line function is one function, and the next one is not swallowed', () => {
  const f = read('oneline.ruu', [
    'fn one() -> int32 { return 1; }',
    'fn two() -> int32 { return 2; }',
    '',
  ].join('\n'));
  assert.equal(f.get('one'), 'fn one() -> int32 { return 1; }');
  assert.equal(f.get('two'), 'fn two() -> int32 { return 2; }');
});

test('the real drawing code still parses: every copy yields the same body for a shared function', () => {
  const ref = functions('examples/gfx/gfx.ruu');
  assert.ok(ref.has('blend'), 'the reference parses');
  for (const copy of ['engine/gpu/gfx.llvm.ruu', 'examples/demo/kitweb/gfx.canvas.ruu', 'examples/gfx/gfx_fb.ruu']) {
    assert.equal(functions(copy).get('blend'), ref.get('blend'), `${copy}: blend is the same body`);
  }
});

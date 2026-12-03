// Unit tests for `ruu fmt` (compiler/format/formatter.js): the canonical layout rules
// themselves, on hand-written sources small enough to read. The corpus-wide idempotence
// sweep over examples/ and compiler/stdruu/ lives in format_idempotence.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { format } from '../compiler/format/formatter.js';

// Every case must be a fixed point after one pass: fmt(fmt(x)) === fmt(x).
const idempotent = (src) => {
  const once = format(src);
  assert.equal(format(once), once, 'format is not idempotent');
  return once;
};

test('re-indents from brace nesting, two spaces per level', () => {
  assert.equal(
    idempotent('fn f() {\nlet x = 1\nif x > 0 {\nlet y = 2\n}\n}\n'),
    'fn f() {\n  let x = 1\n  if x > 0 {\n    let y = 2\n  }\n}\n',
  );
});

test('a line that starts by closing sits at the level it closes', () => {
  assert.equal(
    idempotent('fn f(x: int) -> int {\nif x > 0 {\n1\n} else {\n2\n}\n}\n'),
    'fn f(x: int) -> int {\n  if x > 0 {\n    1\n  } else {\n    2\n  }\n}\n',
  );
});

test('removes trailing whitespace and collapses blank runs, drops edge blanks', () => {
  assert.equal(
    idempotent('\n\nfn f() {   \n  let x = 1\t\n\n\n\n  let y = 2\n}\n\n\n'),
    'fn f() {\n  let x = 1\n\n  let y = 2\n}\n',
  );
});

test('trailing spaces go but a carriage-return line ending stays', () => {
  assert.equal(
    idempotent('fn f() {\r\n  let x = 1   \r\n}\r\n'),
    'fn f() {\r\n  let x = 1\r\n}\r\n',
  );
});

test('braces inside strings never move indentation', () => {
  const src = 'fn f() {\n  let a = "}}{{"\n  let b = "}} // not a comment {{ /* nor this */"\n  let c = 1\n}\n';
  assert.equal(idempotent(src), src);
});

test('multi-line strings keep every byte of their continuation lines', () => {
  const src = 'fn f() {\n  let s = "sum: {add(\n    1,\n      2\n  )} done"\n  return s\n}\n';
  assert.equal(idempotent(src), src);
});

test('blank lines and trailing spaces inside a multi-line string are content', () => {
  const src = 'fn f() {\n  let s = "line one\n   \n  line three  "\n  return s\n}\n';
  assert.equal(idempotent(src), src);
});

test('braces inside line comments and block comments never move indentation', () => {
  const src = 'fn f() {\n  // }}} {{{\n  /* { [ ( */\n  let x = 1 // }\n}\n';
  assert.equal(idempotent(src), src);
});

test('block comments nest: an inner */ does not expose the outer comment as code', () => {
  // The `}` here sits inside the outer comment; counting it would wrongly dedent
  // the comment line and the real code after it.
  const src = 'fn f() {\n  /* outer /* inner */ } */\n  let x = 1\n}\n';
  assert.equal(idempotent(src), src);
  const deep = 'fn f() {\n  if true {\n    /* a /* b /* c */ d { ( [ */ e */\n    let x = 1\n  }\n}\n';
  assert.equal(idempotent(deep), deep);
});

test('a quote inside a block comment is not a string start', () => {
  const src = 'fn f() {\n  /* the string "x" here is prose */\n  let x = 1\n}\n';
  assert.equal(idempotent(src), src);
});

test('blank lines inside a block comment stay blank, without indent spaces', () => {
  const src = 'fn f() {\n  /* comment\n\n  more */\n  let x = 1\n}\n';
  const out = idempotent(src);
  assert.equal(out, src);
  assert.ok(!out.split('\n').some((l) => /^ +$/.test(l)), 'whitespace-only line in output');
});

test('contract lines sit one level under their function header', () => {
  const src = 'fn deposit(a: int, amt: int) -> int\nrequire amt > 0\nensure result > 0\n{\na + amt\n}\n';
  assert.equal(
    idempotent(src),
    'fn deposit(a: int, amt: int) -> int\n  require amt > 0\n  ensure result > 0\n{\n  a + amt\n}\n',
  );
});

test('a leading byte order mark survives and does not shift string masking', () => {
  // With the BOM counted, every lexer span would sit one byte left of its text and the
  // bracket count on lines with strings could drift.
  const src = '﻿fn f() {\n  let x = g("a") + h("b")\n}\n';
  const out = idempotent(src);
  assert.equal(out, src);
  assert.equal(out.charCodeAt(0), 0xFEFF);
});

test('match arms and nested closures format level by level', () => {
  const src = 'fn area(s: int) -> int {\nmatch s {\n1 => 0,\n2 => {\nlet r = 3\nr * r\n},\n_ => 4,\n}\n}\n';
  assert.equal(
    idempotent(src),
    'fn area(s: int) -> int {\n  match s {\n    1 => 0,\n    2 => {\n      let r = 3\n      r * r\n    },\n    _ => 4,\n  }\n}\n',
  );
});

test('already-canonical files are returned unchanged', () => {
  const src = 'const LIMIT: int = 1_000\n\nfn main() -> int {\n  let xs = [1, 2, 3]\n  xs.len()\n}\n';
  assert.equal(format(src), src);
});

test('a file that is only comments and blanks ends with one newline', () => {
  assert.equal(idempotent('// just a note\n'), '// just a note\n');
  assert.equal(idempotent('\n\n\n'), '\n');
});

test('lexer errors propagate instead of producing a half-formatted file', () => {
  assert.throws(() => format('fn f() {\n  let s = "unterminated\n}\n'), /unterminated string/);
  assert.throws(() => format('fn f() {\n  /* never closed\n}\n'), /unterminated block comment/);
});

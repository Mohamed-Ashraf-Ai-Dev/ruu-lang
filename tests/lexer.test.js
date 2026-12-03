import test from 'node:test';
import assert from 'node:assert/strict';
import { lex, LexError } from '../compiler/lexer/lexer.js';
import { T } from '../compiler/lexer/tokens.js';

const vals = (s) => lex(s).slice(0, -1).map((t) => t.value);

test('keywords vs identifiers', () => {
  const t = lex('let shield_x = shield');
  assert.deepEqual(t.map((x) => x.kind), [T.Keyword, T.Ident, T.Op, T.Keyword, T.EOF]);
});

test('integer literals: decimal, hex, binary, separators', () => {
  assert.deepEqual(vals('42 1_000 0xFF 0b1010'), [42n, 1000n, 255n, 10n]);
});

test('128-bit literals keep full precision', () => {
  assert.deepEqual(vals('340282366920938463463374607431768211455'), [2n ** 128n - 1n]);
});

test('float and decimal literals', () => {
  const t = lex('1.5 19.99d 7d');
  assert.equal(t[0].kind, T.Float);
  assert.equal(t[1].kind, T.Decimal);
  assert.equal(t[1].value, '19.99');
  assert.equal(t[2].value, '7');
});

test('ranges are not floats', () => {
  assert.deepEqual(vals('1..5'), [1n, '..', 5n]);
  assert.deepEqual(vals('1..=5'), [1n, '..=', 5n]);
});

test('strings and escapes', () => {
  assert.deepEqual(vals('"a\\n\\u{1F600}\\"b"'), ['a\n\u{1F600}"b']);
});

test('comments, including nested block comments', () => {
  assert.deepEqual(vals('a // x\n b /* o /* i */ o */ c'), ['a', 'b', 'c']);
});

test('longest operator wins', () => {
  assert.deepEqual(vals('a <<= b ?? c -> d'), ['a', '<<=', 'b', '??', 'c', '->', 'd']);
});

test('positions are 1-based and track newlines', () => {
  const t = lex('a\n  bb');
  assert.deepEqual([t[1].line, t[1].col], [2, 3]);
});

test('malformed input is rejected', () => {
  assert.throws(() => lex('"abc'), LexError);
  assert.throws(() => lex('/* x'), LexError);
  assert.throws(() => lex('"\\q"'), LexError);
  assert.throws(() => lex('`'), LexError);
  assert.throws(() => lex('"\\u{D800}"'), LexError);
  assert.throws(() => lex('0x'), LexError);
});

test('empty input yields only EOF', () => {
  assert.deepEqual(lex('').map((t) => t.kind), [T.EOF]);
});

test('float exponents', () => {
  assert.deepEqual(vals('1e3 2.5E-2 1.0e0'), [1000, 0.025, 1]);
  assert.equal(lex('1e3')[0].kind, T.Float);
  // A number may not run into letters (tests/lexer_number_suffix.test.js): `1else` is an error,
  // not `1` followed by `else`, and a lone `e` is not an exponent.
  assert.throws(() => lex('1else'), LexError);
  assert.deepEqual(vals('1 else'), [1n, 'else']);
});

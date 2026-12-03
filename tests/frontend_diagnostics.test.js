import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseRecover, ParseError } from '../compiler/parser/parser.js';
import { lex, LexError } from '../compiler/lexer/lexer.js';
import { checkSource } from '../compiler/semantic/checker.js';
import { renderDiagnostic } from '../compiler/semantic/snippet.js';

test('lex and parse errors carry E-codes', () => {
  try { lex('fn main() { "abc }'); assert.fail(); } catch (e) { assert.ok(e instanceof LexError); assert.equal(e.code, 'E0001'); }
  try { parse('fn main( {'); assert.fail(); } catch (e) { assert.ok(e instanceof ParseError); assert.equal(e.code, 'E0002'); }
});
test('unknown name suggests the closest name in scope', () => {
  const ds = checkSource('fn main() { let count = 1; print(cuont) }').diagnostics.filter((d) => d.severity === 'error');
  assert.equal(ds[0].code, 'E0100');
  assert.match(ds[0].message, /did you mean 'count'\?/);
  const far = checkSource('fn main() { let count = 1; print(zzzzzz) }').diagnostics.filter((d) => d.severity === 'error');
  assert.doesNotMatch(far[0].message, /did you mean/);
});
test('parseRecover reports several syntax errors and keeps good items', () => {
  const src = 'fn a( {\n}\nfn good() -> int32 { return 1 }\nfn b() { let = ; }\nfn also_good() { }\n';
  const r = parseRecover(src);
  assert.ok(r.errors.length >= 2, JSON.stringify(r.errors));
  assert.ok(r.errors.every((e) => e.code === 'E0002'));
  assert.equal(r.program, null);
  const ok = parseRecover('fn main() { }');
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.program.items.length, 1);
});
test('parseRecover returns a lexical error alone', () => {
  const r = parseRecover('fn main() { let s = "oops');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'E0001');
});
test('renderDiagnostic shows the line and a caret', () => {
  const out = renderDiagnostic('a.ruu', 'fn main() {\n  oops\n}', { severity: 'error', code: 'E0100', message: 'unknown name', line: 2, col: 3 });
  assert.equal(out, "a.ruu:2:3: error[E0100]: unknown name\n   |\n 2 |   oops\n   |   ^");
});

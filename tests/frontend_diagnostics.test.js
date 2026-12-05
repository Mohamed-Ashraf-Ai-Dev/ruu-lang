import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseRecover, ParseError } from '../compiler/parser/parser.js';
import { lex, LexError } from '../compiler/lexer/lexer.js';
import { readFileSync } from 'node:fs';
import { checkSource } from '../compiler/semantic/checker.js';
import { renderDiagnostic } from '../compiler/semantic/snippet.js';

test('lex and parse errors carry E-codes', () => {
  try { lex('fn main() { "abc }'); assert.fail(); } catch (e) { assert.ok(e instanceof LexError); assert.equal(e.code, 'E0400'); }
  try { parse('fn main( {'); assert.fail(); } catch (e) { assert.ok(e instanceof ParseError); assert.equal(e.code, 'E0400'); }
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
  assert.ok(r.errors.every((e) => e.code === 'E0400'));
  assert.equal(r.program, null);
  const ok = parseRecover('fn main() { }');
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.program.items.length, 1);
});
test('parseRecover returns a lexical error alone', () => {
  const r = parseRecover('fn main() { let s = "oops');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].code, 'E0400');
});
test('renderDiagnostic shows the line and a caret', () => {
  const out = renderDiagnostic('a.ruu', 'fn main() {\n  oops\n}', { severity: 'error', code: 'E0100', message: 'unknown name', line: 2, col: 3 });
  assert.equal(out, "a.ruu:2:3: error[E0100]: unknown name\n   |\n 2 |   oops\n   |   ^");
});

test('did-you-mean covers types, traits, fields, methods, variants and associated functions', () => {
  const first = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error')[0];
  const type = first('struct Point { x: int32 }\nfn main() { let p: Pont = Point { x: 1 }; print(to_string(p.x)); }');
  assert.equal(type.code, 'E0101');
  assert.match(type.message, /did you mean 'Point'\?/);
  const trait = first('trait Shape { fn area(&self) -> int32; }\nstruct P { x: int32 }\nimpl Shpae for P { fn area(&self) -> int32 { return self.x; } }\nfn main() { let p = P { x: 1 }; print(to_string(p.x)); }');
  assert.equal(trait.code, 'E0101');
  assert.match(trait.message, /did you mean 'Shape'\?/);
  const field = first('struct P { x: int32, y: int32 }\nfn main() { let p = P { x: 1, y: 2 }; print(to_string(p.z)); }');
  assert.equal(field.code, 'E0208');
  assert.match(field.message, /did you mean 'x', 'y'\?/);
  const method = first('struct P { x: int32 }\nimpl P { fn get(&self) -> int32 { return self.x; } }\nfn main() { let p = P { x: 1 }; print(to_string(p.gte())); }');
  assert.equal(method.code, 'E0225');
  assert.match(method.message, /did you mean 'get'\?/);   // a swapped pair costs one edit
  const variant = first('enum E { A, B }\nfn main() { let e = E::C; print("x"); }');
  assert.equal(variant.code, 'E0100');
  assert.match(variant.message, /did you mean 'A', 'B'\?/);
  const assoc = first('struct P { x: int32 }\nimpl P { fn make() -> P { return P { x: 1 }; } }\nfn main() { let p = P::mkae(); print(to_string(p.x)); }');
  assert.equal(assoc.code, 'E0100');
  assert.match(assoc.message, /did you mean 'make'\?/);
  const far = first('struct P { x: int32 }\nimpl P { fn get(&self) -> int32 { return self.x; } }\nfn main() { let p = P { x: 1 }; print(to_string(p.zzzz())); }');
  assert.doesNotMatch(far.message, /did you mean/);
});

test('a misspelt declaration keyword names the keyword meant', () => {
  for (const [src, word] of [['fnn main() { }', 'fn'], ['sturct P { x: int32 }', 'struct'], ['imppl P { }', 'impl']]) {
    try { parse(src); assert.fail('expected a parse error for ' + src); } catch (e) {
      assert.ok(e instanceof ParseError);
      assert.match(e.message, new RegExp(`did you mean '${word}'\\?`));
    }
  }
});

test('parseRecover keeps the items that did parse', () => {
  const r = parseRecover('fnn a() { }\nfn good() -> int32 { return 1; }\nfn b() { let = ; }\nfn also_good() { }\n');
  assert.equal(r.errors.length, 2);
  assert.equal(r.program, null);
  assert.deepEqual(r.items.map((i) => i.name), ['good', 'b', 'also_good']);   // b keeps its good statements
  const clean = parseRecover('fn main() { }');
  assert.deepEqual(clean.items.map((i) => i.name), ['main']);
});

test('a misspelt statement keyword names the keyword meant', () => {
  for (const [src, word] of [['fn main() { retturn 1; }', 'return'], ['fn main() { whiel true { } }', 'while']]) {
    try { parse(src); assert.fail('expected a parse error for ' + src); } catch (e) {
      assert.ok(e instanceof ParseError);
      assert.match(e.message, new RegExp(`unknown statement '.*' \\(did you mean '${word}'\\?\\)`));
    }
  }
  // A name that merely sits near a keyword must not be guessed at: `foo bar;` is a missing
  // ';' or a stray word, not a misspelt 'for'.
  try { parse('fn main() { foo bar; }'); assert.fail(); } catch (e) { assert.doesNotMatch(e.message, /did you mean/); }
});

test('parseRecover reports each bad statement and keeps the good ones', () => {
  const r = parseRecover('fn main() { let = ; let = ; let ok = 1; }\nfn other() { return 1; }\n');
  assert.equal(r.errors.length, 2);
  assert.deepEqual(r.errors.map((e) => e.col), [17, 25]);
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.items[0].body.stmts.map((s) => s.type), ['Let']);
  assert.equal(r.program, null);
});

test('parseRecover always returns on truncated input', () => {
  const src = readFileSync(new URL('../examples/generics.ruu', import.meta.url), 'utf8');
  for (let n = 0; n <= src.length; n += 37) {
    const part = src.slice(0, n);
    const r = parseRecover(part);
    assert.ok(Array.isArray(r.errors) && Array.isArray(r.items), 'no result at ' + n);
    // A cut that lands on a comment or item boundary can still be valid code, so the
    // invariant is that recovery always answers and never hands back a half-built item.
    if (r.errors.length === 0) assert.ok(r.program, 'clean result at ' + n + ' has no program');
    for (const e of r.errors) assert.ok(e.line > 0 && e.col > 0 && typeof e.message === 'string');
    for (const it of r.items) assert.equal(typeof it.type, 'string');
  }
});

test('a type mismatch names the conversion that fixes it', () => {
  const first = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error')[0];
  const narrow = first('fn main() { let a: int32 = 1; let b: int64 = a; print(to_string(b)); }');
  assert.equal(narrow.code, 'E0200');
  assert.match(narrow.message, /convert explicitly with `as int64`/);
  const deref = first('fn take(s: string) { print(s); }\nfn main() { let s = "x"; take(&s); }');
  assert.equal(deref.code, 'E0200');
  assert.match(deref.message, /dereference it with `\*value`/);
  const plain = first('fn main() { let a: bool = 1; print(to_string(a)); }');
  assert.doesNotMatch(plain.message, /convert explicitly|dereference/);
});

test('an implicit &mut borrow needs a mutable place, like an explicit one', () => {
  const src = (decl) => `struct P { x: int32 }\nfn bump(p: &mut P) { p.x = p.x + 1; }\nfn main() { ${decl} p = P { x: 1 }; bump(p); print(to_string(p.x)); }`;
  const bad = checkSource(src('let')).diagnostics.filter((d) => d.severity === 'error');
  assert.ok(bad.some((d) => d.code === 'E0300' && /not mutable/.test(d.message)), JSON.stringify(bad));
  const good = checkSource(src('var')).diagnostics.filter((d) => d.severity === 'error');
  assert.deepEqual(good, []);
});

test('an assignment where a condition belongs points at ==', () => {
  const one = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error')[0];
  const ifErr = one('fn main() { var x = 1; if x = 2 { print("y"); } }');
  assert.equal(ifErr.code, 'E0227');
  assert.match(ifErr.message, /write '==' instead of '='/);
  const whileErr = one('fn main() { var x = 1; while x = 2 { print("y"); } }');
  assert.equal(whileErr.code, 'E0227');
  assert.match(whileErr.message, /'=='/);
});

test('a string where a number belongs names the parse function', () => {
  const one = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error')[0];
  assert.match(one('fn main() { let x: int32 = "s"; print(to_string(x)); }').message, /string::parse_int/);
  assert.match(one('fn main() { let x: float64 = "s"; print(to_string(x)); }').message, /string::parse_float/);
});

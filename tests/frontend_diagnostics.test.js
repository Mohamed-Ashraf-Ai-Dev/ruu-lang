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

test('warnings are opt-in and change nothing by default', () => {
  const src = 'fn main() { let a = 1; }';
  assert.deepEqual(checkSource(src).diagnostics, []);
  const r = checkSource(src, { warnings: true });
  assert.equal(r.ok, true);
  assert.equal(r.diagnostics.length, 1);
  assert.equal(r.diagnostics[0].severity, 'warning');
  assert.equal(r.diagnostics[0].code, 'E0228');
  assert.match(r.diagnostics[0].message, /never used/);
});

test('a binding that is used is not reported, and _ says it is deliberate', () => {
  const warns = (src) => checkSource(src, { warnings: true }).diagnostics.filter((d) => d.severity === 'warning');
  assert.deepEqual(warns('fn main() { let a = 1; print(to_string(a)); }'), []);
  // borrowing a name uses it
  assert.deepEqual(warns('fn take(s: &string) { print(*s); }\nfn main() { let s = "x"; take(&s); }'), []);
  // a leading underscore is the way to say the binding is deliberately unused
  assert.deepEqual(warns('fn main() { let _a = 1; }'), []);
  // a generic body checked for two type arguments reports its unused binding once
  const dup = warns('fn id<T>(x: T) -> T { let unused = 1; return x; }\nfn main() { print(to_string(id(1) + id(2))); }');
  assert.equal(dup.length, 1, JSON.stringify(dup));
});

test('a statement that cannot do anything is reported', () => {
  const warns = (src) => checkSource(src, { warnings: true }).diagnostics.filter((d) => d.severity === 'warning');
  const cmp = warns('fn main() { var x = 1; x == 2; }');
  assert.equal(cmp.length, 1);
  assert.equal(cmp[0].code, 'E0229');
  assert.match(cmp[0].message, /write '=' to assign/);
  const bare = warns('fn main() { let a = 1; a; }');
  assert.equal(bare.length, 1);
  assert.equal(bare[0].code, 'E0229');
  assert.match(bare[0].message, /no effect/);
  // a call is a statement even when its value is discarded
  assert.deepEqual(warns('fn f() -> int32 { return 1; }\nfn main() { f(); }'), []);
});

test('a discarded testing::check is an error, because the assertion cannot fail', () => {
  const errs = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');
  const bare = errs('fn main() { testing::check(true, "held"); }');
  assert.equal(bare.length, 1, JSON.stringify(bare));
  assert.equal(bare[0].code, 'E0235');
  assert.match(bare[0].message, /cannot fail/);
  const failed = errs('fn main() { testing::fail("boom"); }');
  assert.equal(failed.length, 1, JSON.stringify(failed));
  assert.equal(failed[0].code, 'E0235');
  // A Result that is required, printed or bound is used, so there is nothing to report.
  assert.deepEqual(errs('fn main() { testing::require(testing::check(true, "held"), "main"); }'), []);
  assert.deepEqual(errs('fn main() { print(to_string(testing::check(false, "printed"))); }'), []);
  assert.deepEqual(errs('fn main() { let r = testing::fail("bound"); print(testing::describe(r)); }'), []);
});

test('no warning is reported while the program has an error', () => {
  const ds = checkSource('fn main() { let a = 1; x == 2; print(y); }', { warnings: true }).diagnostics;
  assert.ok(ds.length > 0);
  assert.ok(ds.every((d) => d.severity === 'error'), JSON.stringify(ds));
});

test('the caret lines up under a wide or a combining character', () => {
  const pad = (src) => {
    const d = checkSource(src).diagnostics.find((x) => x.severity === 'error');
    const lines = renderDiagnostic('t.ruu', src, d).split('\n');
    return lines[lines.length - 1].indexOf('^') - '   | '.length;
  };
  // 32 characters stand before the token in every case; the columns are what differ.
  assert.equal(pad('fn main() { let s = "ab"; print(y); }'), 32);
  assert.equal(pad('fn main() { let s = "\u{1F600}"; print(y); }'), 32);
  // a wide character takes two columns
  assert.equal(pad('fn main() { let s = "\u53D8\u91CF"; print(y); }'), 34);
  // a combining mark takes none
  assert.equal(pad('fn main() { let s = "\u0645\u064F\u062D\u064E\u0645\u064E\u0651\u064E\u062F"; print(y); }'), 34);
});

test("an 'if' with a value and no 'else' says so at the if", () => {
  const one = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error')[0];
  const d = one('fn main() { let a = if true { 1 }; }');
  assert.equal(d.code, 'E0205');
  assert.match(d.message, /add an 'else' branch/);
  // a branch that is a statement needs no else
  assert.deepEqual(checkSource('fn main() { if true { print("x"); } }').diagnostics, []);
});

test('a declaration inside a function says where it belongs', () => {
  try { parse('fn main() { const X: int32 = 1; }'); assert.fail(); }
  catch (e) {
    assert.equal(e.code, 'E0400');
    assert.match(e.message, /starts a declaration, which goes at the top level/);
  }
  // an ordinary stray keyword keeps the plain message
  assert.match((() => { try { parse('fn main() { let a = seal; }'); } catch (e) { return e.message; } })(), /unexpected keyword 'seal'/);
});

test('a method name a string does not have points at the library function', () => {
  const one = (call) => checkSource(`fn main() { let s = "x"; print(to_string(s.${call})); }`).diagnostics.filter((d) => d.severity === 'error')[0];
  // the length of a string is a function, not a method, under any of the names people try
  for (const call of ['len()', 'length()', 'lenght()']) {
    assert.match(one(call).message, /use len\(s\) for bytes or string::char_len\(s\) for characters/, call);
  }
  // a near miss for a library function names the function
  assert.match(one('char_lenght()').message, /string::char_len\(s, \.\.\.\)/);
  assert.match(one('is_emptyy()').message, /string::is_empty\(s, \.\.\.\)/);
  // a name that is nothing like a library function gets no wrong pointer
  assert.doesNotMatch(one('zzzz()').message, /library function/);
});

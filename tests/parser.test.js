import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseExpression, ParseError } from '../compiler/parser/parser.js';

const only = (src) => parse(src).items[0];
// Compact S-expression view of arithmetic so precedence is easy to assert.
const sx = (e) => {
  switch (e.type) {
    case 'Binary': return `(${e.op} ${sx(e.left)} ${sx(e.right)})`;
    case 'Unary': return `(${e.op}${sx(e.operand)})`;
    case 'IntLit': return String(e.value);
    case 'Path': return e.segments.join('::');
    case 'Paren': return sx(e.expr);
    case 'Cast': return `(as ${sx(e.expr)} ${e.ty.name})`;
    case 'Assign': return `(${e.op} ${sx(e.target)} ${sx(e.value)})`;
    default: return e.type;
  }
};

test('operator precedence and associativity', () => {
  assert.equal(sx(parseExpression('1 + 2 * 3')), '(+ 1 (* 2 3))');
  assert.equal(sx(parseExpression('1 - 2 - 3')), '(- (- 1 2) 3)');
  assert.equal(sx(parseExpression('a ?? b ?? c')), '(?? a (?? b c))');
  assert.equal(sx(parseExpression('a || b && c == d')), '(|| a (&& b (== c d)))');
  assert.equal(sx(parseExpression('-a * b')), '(* (-a) b)');
  assert.equal(sx(parseExpression('x as int64 + 1')), '(+ (as x int64) 1)');
  assert.equal(sx(parseExpression('a = b += 1')), '(= a (+= b 1))');
});

test('function with generics, contracts and a tail expression', () => {
  const f = only(`
    pub fn withdraw<T: Number>(mut acct: Account, amt: money) -> money
      require amt > 0d
      ensure acct.balance == old(acct.balance) - amt
    {
      acct.balance - amt
    }`);
  assert.equal(f.type, 'Fn');
  assert.equal(f.pub, true);
  assert.equal(f.generics[0].name, 'T');
  assert.equal(f.params[0].mut, true);
  assert.equal(f.requires.length, 1);
  assert.equal(f.ensures.length, 1);
  assert.equal(f.ensures[0].right.left.type, 'Old');
  assert.equal(f.body.tail.type, 'Binary');
});

test('struct with fields and invariants', () => {
  const s = only('struct Account { pub id: secure_id, balance: money, invariant balance >= 0d }');
  assert.deepEqual(s.fields.map((f) => f.name), ['id', 'balance']);
  assert.equal(s.invariants.length, 1);
});

test('enum, trait, impl', () => {
  const e = only('enum Shape { Dot, Circle(float64), Rect(float64, float64) }');
  assert.deepEqual(e.variants.map((v) => v.fields.length), [0, 1, 2]);
  const t = only('trait Area { fn area(self) -> float64; }');
  assert.equal(t.methods[0].body, null);
  const i = only('impl Area for Shape { fn area(self) -> float64 { 0.0 } }');
  assert.equal(i.trait.name, 'Area');
  assert.equal(i.target.name, 'Shape');
});

test('types: optional, refs, arrays, nested generics, fn types', () => {
  const f = only('fn f(a: ?int32, b: &mut [uint8], c: Vec<Vec<int64>>, d: fn(int32) -> bool, e: [byte; 4]) {}');
  const [a, b, c, d, e] = f.params.map((p) => p.ty);
  assert.equal(a.type, 'OptionalType');
  assert.equal(b.type, 'RefType');
  assert.equal(b.mut, true);
  assert.equal(c.args[0].args[0].name, 'int64');
  assert.equal(d.type, 'FnType');
  assert.equal(e.len, 4n);
});

test('match with guards, or-patterns, ranges and variants', () => {
  const e = parseExpression(`match x {
    0 => a,
    1 | 2 => b,
    3..=9 => c,
    n if n < 0 => d,
    Some(v) => v,
    Shape::Dot => e,
    _ => f,
  }`);
  const kinds = e.arms.map((a) => a.pattern.type);
  assert.deepEqual(kinds, ['LiteralPattern', 'OrPattern', 'RangePattern', 'BindingPattern',
    'VariantPattern', 'VariantPattern', 'WildcardPattern']);
  assert.ok(e.arms[3].guard);
});

test('statements: let/var, loops, control flow, assert', () => {
  const f = only(`fn main() {
    let x: int32 = 1;
    var total = 0;
    for i in 0..10 { total += i; }
    while total > 0 { total -= 1; if total == 3 { break; } }
    loop { continue; }
    assert total == 0, "done";
    return;
  }`);
  assert.deepEqual(f.body.stmts.map((s) => s.type),
    ['Let', 'Let', 'For', 'While', 'Loop', 'Assert', 'Return']);
  assert.equal(f.body.stmts[1].mutable, true);
});

test('struct literals are not parsed in conditions', () => {
  const e = parseExpression('if ready { Point { x: 1, y } } else { none }');
  assert.equal(e.then.tail.type, 'StructLit');
  assert.equal(e.then.tail.fields[1].value.type, 'Path');
  assert.equal(e.cond.type, 'Path');
});

test('postfix chains, optional chaining, try, indexing, await', () => {
  const e = parseExpression('await a.b(1)?.c[2]?');
  assert.equal(e.type, 'Await');
  assert.equal(e.operand.type, 'Try');
  assert.equal(e.operand.operand.type, 'Index');
});

test('closures, borrows, casts, ranges, turbofish', () => {
  assert.equal(parseExpression('|a, b: int32| a + b').type, 'Closure');
  assert.equal(parseExpression('||  1').params.length, 0);
  assert.equal(parseExpression('move |x| x').isMove, true);
  assert.equal(parseExpression('&mut v').mut, true);
  assert.equal(parseExpression('0..=n').inclusive, true);
  assert.equal(parseExpression('parse::<int32>(s)').callee.typeArgs[0].name, 'int32');
});

test('unsafe and atomic blocks', () => {
  const f = only('fn f() { unsafe { x; } atomic { y; } }');
  assert.equal(f.body.stmts[0].expr.type, 'UnsafeBlock');
  assert.equal(f.body.tail.type, 'AtomicBlock');
});

test('modules, imports, aliases, consts, type aliases', () => {
  const p = parse('module app.main; import std.crypto as c; const MAX: uint32 = 10; type Id = secure_id;');
  assert.deepEqual(p.items.map((i) => i.type), ['Module', 'Import', 'Const', 'TypeAlias']);
  assert.equal(p.items[1].alias, 'c');
});

test('syntax errors carry positions and do not hang', () => {
  assert.throws(() => parse('fn f( {'), ParseError);
  assert.throws(() => parse('fn f() { let x = ; }'), ParseError);
  assert.throws(() => parse('fn f() { 1 2 }'), ParseError);
  assert.throws(() => parse('fn f() {'), ParseError);
  assert.throws(() => parse('fn f(x) {}'), /needs a type/);
  assert.throws(() => parse('let x = 1;'), /declaration/);
  try { parse('fn f() {\n  let = 1;\n}'); assert.fail(); }
  catch (e) { assert.equal(e.line, 2); }
});

test('rule is a function that must carry a contract clause', () => {
  const f = only('rule r(x: int64) -> int64 require x > 0 ensure result > 0 { return x; }');
  assert.equal(f.type, 'Fn');
  assert.equal(f.isRule, true);
  assert.equal(f.requires.length, 1);
  assert.equal(f.ensures.length, 1);
  assert.equal(only('pub rule r(x: int64) -> int64 require x > 0 { return x; }').pub, true);
  assert.throws(() => parse('rule r(x: int64) -> int64 { return x; }'), (e) => e instanceof ParseError && /needs at least one require or ensure/.test(e.message));
});

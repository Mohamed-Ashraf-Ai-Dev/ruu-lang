import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../compiler/parser/parser.js';
import { checkSource } from '../compiler/semantic/checker.js';

const parseError = (src) => { try { parse(src); } catch (e) { return e.message; } return null; };
const errors = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');

for (const word of ['seal', 'ref', 'where', 'shield']) {
  test(`'${word}' as a name says it is a reserved word`, () => {
    const m = parseError(`fn main() { let ${word} = 1; }`);
    assert.match(m, new RegExp(`expected identifier, found '${word}' \\('${word}' is a reserved word`));
  });
}

test('a plain bad token keeps the short identifier error', () => {
  assert.match(parseError('fn main() { let 5 = 1; }'), /expected identifier, found '5'$/);
});

for (const kw of ['return', 'break', 'continue']) {
  test(`'${kw}' in expression position explains itself`, () => {
    const m = parseError(`fn f(x: int32) -> int32 { let y = match x { 1 => ${kw}, _ => 2 }; y }`);
    assert.match(m, new RegExp(`'${kw}' is a statement, not a value`));
  });
}

test('a match pattern reusing a local name gets the clearer E0102', () => {
  const ds = errors('fn main(){let x=100;let o:?int64=5;match o {some(x)=>print(to_string(x)),none=>{}}}');
  assert.ok(ds.some((d) => d.code === 'E0102' && /pattern name 'x' is already in use/.test(d.message)), JSON.stringify(ds));
});

test('matching a &int32 with a literal hints at *name', () => {
  const ds = errors('fn f(r: &int32) { match r { 1 => {}, _ => {} } }');
  assert.ok(ds.some((d) => d.code === 'E0212' && /write \*name/.test(d.message)), JSON.stringify(ds));
});

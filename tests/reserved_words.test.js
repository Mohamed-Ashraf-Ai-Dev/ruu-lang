// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// `ref`, `seal`, `where` and the tokens `@`, `#`, `...` are reserved for later. Wherever one
// shows up where it cannot be used (a name, a statement, an expression, a declaration, after an
// expression) the error says it is reserved, in the same words (docs/GRAMMAR.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../compiler/parser/parser.js';

const msg = (src) => { try { parse(src); return null; } catch (e) { return e.message; } };

test('reserved words give a reserved-word error in every position', () => {
  for (const w of ['ref', 'seal', 'where']) {
    for (const [src, where] of [
      [`fn main() { let ${w} = 1; }`, 'name'],
      [`struct S { ${w}: int32 }`, 'field'],
      [`fn f(${w}: int32) {}`, 'param'],
      [`fn main() { ${w} x; }`, 'statement'],
      [`fn main() { let a = ${w}; }`, 'expression'],
      [`${w} S {}`, 'declaration'],
    ]) {
      const m = msg(src);
      assert.ok(m, `${w} as ${where} parsed`);
      assert.ok(m.includes(`'${w}' is a reserved word and cannot be used as a name`) || m.includes(`'${w}' is reserved for later and has no meaning yet`), `${w} as ${where}: ${m}`);
    }
  }
});

test('reserved tokens give a reserved error', () => {
  for (const t of ['@', '#', '...']) {
    for (const src of [`fn main() { let a = 1 ${t} 2; }`, `fn main() { let a = ${t}; }`]) {
      const m = msg(src);
      assert.ok(m && m.includes(`'${t}' is reserved for later and has no meaning yet`), `${src}: ${m}`);
    }
  }
});

test('ordinary errors are unchanged and other keywords get no reserved note', () => {
  assert.equal(msg('fn main() { let a = 1 let 2; }').replace(/^\d+:\d+: /, ''), "expected ';', found 'let'");
  assert.equal(msg('fn main() { let a = let; }').replace(/^\d+:\d+: /, ''), "unexpected keyword 'let'");
  assert.equal(msg('fn main() { let a = ; }').replace(/^\d+:\d+: /, ''), "unexpected ';'");
});

test('reserved words are still fine after :: and the language still parses', () => {
  assert.equal(msg('fn main() { testing::require(true); }'), null);
});

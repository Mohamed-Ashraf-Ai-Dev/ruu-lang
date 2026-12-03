// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A number literal that runs straight into letters or digits is a lexer error with a clear
// message (it used to lex as a number followed by an identifier and fail later with
// "expected ';', found 'abc'"). Valid literals are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lex, LexError } from '../compiler/lexer/lexer.js';
import { T } from '../compiler/lexer/tokens.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('number followed by letters or digits is rejected', () => {
  for (const [src, lit, rest] of [['12abc', '12abc', 'abc'], ['0x1fg', '0x1fg', 'g'], ['0b102', '0b102', '2'], ['1.5e', '1.5e', 'e'], ['7px', '7px', 'px'], ['1.5x', '1.5x', 'x'], ['2.5d9', '2.5d9', 'd9'], ['1else', '1else', 'else']]) {
    assert.throws(() => lex(`let x = ${src};`), (e) => e instanceof LexError && e.message.includes(`invalid number literal '${lit}'`) && e.message.includes(`'${rest}' cannot follow a number`), src);
  }
});

test('valid number literals still lex', () => {
  const kinds = (s) => lex(s).slice(0, -1).map((t) => t.kind);
  assert.deepEqual(kinds('12_000'), [T.Int]);
  assert.deepEqual(kinds('0xFF_ff'), [T.Int]);
  assert.deepEqual(kinds('0b1010'), [T.Int]);
  assert.deepEqual(kinds('1e9'), [T.Float]);
  assert.deepEqual(kinds('2.5E-3'), [T.Float]);
  assert.deepEqual(kinds('10d'), [T.Decimal]);
  assert.deepEqual(kinds('3.25d'), [T.Decimal]);
  assert.deepEqual(kinds('1..5'), [T.Int, T.Op, T.Int]);
  assert.deepEqual(kinds('12 abc'), [T.Int, T.Ident]);
  assert.deepEqual(kinds('t.0.1'), [T.Ident, T.Op, T.Int, T.Op, T.Int]);
});

test('the CLI reports it at the right place on run and build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-lexnum-'));
  try {
    const file = join(dir, 'n.ruu');
    writeFileSync(file, 'fn main() {\n  let x = 12abc;\n}\n');
    const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
    for (const args of [['run', file], ['build', file, `--out=${join(dir, 'o')}`], ['check', file]]) {
      const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
      assert.notEqual(r.status, 0, args[0]);
      assert.match(r.stderr + r.stdout, /n\.ruu:2:11: error\[E0400\]: invalid number literal '12abc'/, args[0]);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

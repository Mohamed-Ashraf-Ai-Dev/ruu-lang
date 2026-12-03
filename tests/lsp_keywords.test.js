// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Completion offers every word the lexer reserves (it used to leave out unsafe, atomic,
// async, await, shield, require, ensure and more), and Analysis.items() returns the loaded
// program's declarations without the dead `|| true` filter it used to carry.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEYWORDS } from '../compiler/lexer/tokens.js';
import { Analysis } from '../compiler/lsp/server.js';

const src = 'fn helper() -> int32 { return 1; }\nfn main() {\n  let x = helper();\n  \n}\n';

test('completion in a function body offers every reserved word', () => {
  const a = new Analysis('/tmp/ruu-lsp-kw/main.ruu', src, () => '');
  const labels = new Set(a.completion(3, 2).map((i) => i.label));
  for (const kw of KEYWORDS) assert.ok(labels.has(kw), `completion is missing the keyword '${kw}'`);
  for (const kw of ['unsafe', 'atomic', 'async', 'await', 'shield', 'require', 'ensure']) assert.ok(labels.has(kw), kw);
});

test('completion keywords are tagged as keywords and filter by prefix', () => {
  const a = new Analysis('/tmp/ruu-lsp-kw/main.ruu', src.replace('  \n', '  un\n'), () => '');
  const items = a.completion(3, 4);
  assert.ok(items.some((i) => i.label === 'unsafe' && i.kind === 14 && i.detail === 'keyword'));
  assert.ok(items.every((i) => i.label.startsWith('un')));
});

test('items() returns the program declarations', () => {
  const a = new Analysis('/tmp/ruu-lsp-kw/main.ruu', src, () => '');
  const names = a.items().map((it) => it.name);
  assert.ok(names.includes('helper') && names.includes('main'));
});

test('the dead `|| true` filter is gone from the language server', () => {
  const s = readFileSync(new URL('../compiler/lsp/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(s, /\|\| true/);
});

// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Token kinds and the reserved word table for Ruu.
// Keywords live in one place so the parser and the formatter agree on them.

export const T = Object.freeze({
  Ident: 'Ident',
  Keyword: 'Keyword',
  Int: 'Int',
  Float: 'Float',
  Decimal: 'Decimal',
  String: 'String',
  Op: 'Op',
  EOF: 'EOF',
});

export const KEYWORDS = new Set([
  'let', 'var', 'const', 'fn', 'return', 'if', 'else', 'while', 'for', 'in', 'loop',
  'break', 'continue', 'match', 'struct', 'enum', 'trait', 'impl', 'module', 'import',
  'pub', 'true', 'false', 'none', 'async', 'await', 'unsafe', 'shield', 'seal',
  'rule', 'require', 'ensure', 'invariant', 'assert', 'verify', 'atomic', 'old',
  'extern', 'move', 'ref', 'mut', 'as', 'where', 'type', 'dyn', 'comptime',
]);

// Longest operators first so the scanner can take the first match.
export const OPERATORS = [
  '<<=', '>>=', '...', '..=',
  '==', '!=', '<=', '>=', '&&', '||', '->', '=>', '::', '..', '+=', '-=', '*=', '/=', '%=',
  '<<', '>>', '?.', '??',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '&', '|', '^', '~', '?', ':', ';', ',', '.',
  '(', ')', '[', ']', '{', '}', '@', '#',
];

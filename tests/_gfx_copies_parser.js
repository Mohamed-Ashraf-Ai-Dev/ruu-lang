// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The function-body reader tests/gfx_copies.test.js compares copies with, and the subject of
// tests/gfx_copies_parser.test.js.
//
// A function's body is the text from its `fn` line to the `}` that closes it, and nothing after.
// Two things make that harder than it reads:
//   - string literals and line comments have to go before braces are counted, or a `{name}` inside
//     a print string, or a `}` inside a comment, ends a function in the wrong place;
//   - a capture that runs to the NEXT `fn` line instead of to the closing brace swallows whatever
//     sits between the two. That is the bug this file was written for: the guard called a
//     byte-identical function "neither identical nor excepted" because one copy carries an extra
//     comment between two shared functions.
import { readFileSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';

export function stripLiterals(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '"') {
      i += 1;
      while (i < line.length && line[i] !== '"') { if (line[i] === '\\') i += 1; i += 1; }
      i += 1;
      out += '""';
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') break;
    out += ch;
    i += 1;
  }
  return out;
}

// path: relative to `root` (default: the working directory), or absolute.
export function functions(path, root = process.cwd()) {
  const out = new Map();
  let cur = null;
  let buf = [];
  let depth = 0;
  let opened = false;
  const file = isAbsolute(path) ? path : join(root, path);
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^(?:pub )?fn ([A-Za-z_0-9]+)/.exec(line);
    if (m && !cur) {
      cur = m[1];
      buf = [line];
      depth = 0;
      opened = false;
    } else if (cur) {
      buf.push(line);
    }
    if (!cur) continue;
    for (const ch of stripLiterals(line)) {
      if (ch === '{') { depth += 1; opened = true; } else if (ch === '}') { depth -= 1; }
    }
    if (opened && depth === 0) {
      out.set(cur, buf.join('\n').replace(/\s+$/, ''));
      cur = null;
      buf = [];
    }
  }
  if (cur) out.set(cur, buf.join('\n').replace(/\s+$/, ''));
  return out;
}

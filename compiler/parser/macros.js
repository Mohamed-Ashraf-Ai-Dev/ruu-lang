// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Compile-time macros, expanded on the token stream before the parser sees it. See docs/MACROS.md.
//
//   macro unless(cond, body) { if !cond { body } }
//   unless!(x > 3, { print("small"); });
//
// A definition is `macro name(p1, p2) { ...tokens... }`, anywhere at the top level of a file; it
// is removed from the stream. A use is `name!(arg1, arg2)`. Arguments are split at commas that
// are not inside brackets. Each use is replaced by the body with every parameter name swapped for
// its argument, an argument that is an expression being wrapped in parentheses so it cannot
// regroup (`double!(a + b)` is `(a + b) * 2`).
//
// Hygiene: a name the body itself binds (`let`, `var`, `for`, a closure parameter) is renamed per
// use, so it can neither capture nor be captured by a name in an argument.
import { T } from '../lexer/tokens.js';

const MAX_EXPANSION_DEPTH = 64;
const MAX_TOKENS = 2_000_000;

export class MacroError extends Error {
  constructor(message, tok) {
    super(`${tok.line}:${tok.col}: ${message}`);
    this.line = tok.line;
    this.col = tok.col;
  }
}

const isOp = (t, v) => t && t.kind === T.Op && t.value === v;
const OPEN = new Set(['(', '[', '{']);
const CLOSE = new Set([')', ']', '}']);

// Index of the token that closes the bracket opened at toks[i].
function matching(toks, i) {
  let depth = 0;
  for (let j = i; j < toks.length; j++) {
    const t = toks[j];
    if (t.kind !== T.Op) continue;
    if (OPEN.has(t.value)) depth++;
    else if (CLOSE.has(t.value) && --depth === 0) return j;
  }
  throw new MacroError(`'${toks[i].value}' is never closed`, toks[i]);
}

// Splits toks[from..to) at top-level commas.
function splitArgs(toks, from, to) {
  const args = [];
  let cur = [];
  let depth = 0;
  for (let j = from; j < to; j++) {
    const t = toks[j];
    if (t.kind === T.Op && OPEN.has(t.value)) depth++;
    if (t.kind === T.Op && CLOSE.has(t.value)) depth--;
    if (depth === 0 && isOp(t, ',')) { args.push(cur); cur = []; } else cur.push(t);
  }
  if (cur.length || args.length) args.push(cur);
  return args;
}

function collect(toks) {
  const macros = new Map();
  const rest = [];
  let depth = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.kind === T.Op && OPEN.has(t.value)) depth++;
    if (t.kind === T.Op && CLOSE.has(t.value)) depth--;
    const isDef = depth === 0 && t.kind === T.Ident && t.value === 'macro'
      && toks[i + 1]?.kind === T.Ident && isOp(toks[i + 2], '(');
    if (!isDef) { rest.push(t); continue; }
    const name = toks[i + 1];
    const close = matching(toks, i + 2);
    if (!isOp(toks[close + 1], '{')) throw new MacroError(`macro '${name.value}' needs a body in braces`, name);
    const end = matching(toks, close + 1);
    const params = splitArgs(toks, i + 3, close).map((a) => {
      if (a.length === 0 || a[0].kind !== T.Ident || (a.length > 1 && !isOp(a[1], ':'))) {
        throw new MacroError(`a macro parameter is a plain name (found ${a[0] ? `'${String(a[0].value)}'` : 'nothing'})`, a[0] ?? name);
      }
      // `name: kind` is accepted; `ident`, `ty`, `block` and `stmts` paste the argument as is,
      // anything else (including no kind) is an expression and is wrapped in parentheses.
      return { name: a[0].value, raw: a.length > 2 && ['ident', 'ty', 'block', 'stmts'].includes(String(a[2].value)), ident: a.length > 2 && String(a[2].value) === 'ident' };
    });
    if (macros.has(name.value)) throw new MacroError(`macro '${name.value}' is already defined`, name);
    const seen = new Set();
    for (const p of params) {
      if (seen.has(p.name)) throw new MacroError(`macro '${name.value}' has two parameters called '${p.name}'`, name);
      seen.add(p.name);
    }
    macros.set(name.value, { name: name.value, params, body: toks.slice(close + 2, end), at: name });
    i = end;
  }
  return { macros, rest };
}

// The names a body binds itself, so each expansion can give them fresh spellings.
function binders(body, paramNames) {
  const out = new Set();
  const add = (t) => { if (t && t.kind === T.Ident && !paramNames.has(t.value)) out.add(t.value); };
  for (let i = 0; i < body.length; i++) {
    const t = body[i];
    if (t.kind === T.Keyword && (t.value === 'let' || t.value === 'var')) {
      if (isOp(body[i + 1], '(')) {
        const close = matching(body, i + 1);
        for (let j = i + 2; j < close; j++) add(body[j]);
      } else add(body[i + 1]);
    } else if (t.kind === T.Keyword && t.value === 'for') add(body[i + 1]);
    else if (isOp(t, '|')) {
      // A closure's parameter list: `|a, b|` where an operand cannot be (after an opener, `,`,
      // `=`, `;`, `=>`, `return` or `move`).
      const p = body[i - 1];
      const prefix = !p || (p.kind === T.Op && ['(', ',', '=', '{', ';', '=>', '[', '||', '&&', '?'].includes(p.value))
        || (p.kind === T.Keyword && ['return', 'move'].includes(p.value));
      if (!prefix) continue;
      let j = i + 1;
      while (j < body.length && !isOp(body[j], '|')) {
        if (body[j].kind === T.Ident && (isOp(body[j - 1], '|') || isOp(body[j - 1], ','))) add(body[j]);
        j++;
      }
      i = j;
    }
  }
  return out;
}

let uses = 0;

function instantiate(m, args, at, stmtPos) {
  if (args.length !== m.params.length) {
    throw new MacroError(`macro '${m.name}' takes ${m.params.length} argument(s), got ${args.length}`, at);
  }
  const byName = new Map(m.params.map((p, i) => [p.name, { arg: args[i], raw: p.raw, ident: p.ident }]));
  const id = ++uses;
  const renamed = binders(m.body, new Set(byName.keys()));
  const out = [];
  const here = (t) => ({ ...t, line: at.line, col: at.col });
  for (let i = 0; i < m.body.length; i++) {
    const t = m.body[i];
    // A name after `.` or `::`, or before `::`, is a member or path segment, and a name written as
    // `{ key:` or `, key:` is a struct field key. None of them is a use
    // of a macro parameter or a local, so they are left as written.
    const fieldKey = t.kind === T.Ident && isOp(m.body[i + 1], ':') && (isOp(m.body[i - 1], '{') || isOp(m.body[i - 1], ','));
    const member = t.kind === T.Ident && (fieldKey || isOp(m.body[i - 1], '.') || isOp(m.body[i - 1], '?.') || isOp(m.body[i - 1], '::') || isOp(m.body[i + 1], '::'));
    // An `ident` parameter is a name to splice in, so it is also replaced after `.` and `::` and before
    // `::` (`o.f`, `math::f`, `m::abs`), but not as a struct field key. It needs a single name there.
    if (t.kind === T.Ident && member && !fieldKey && byName.get(t.value)?.ident) {
      const { arg } = byName.get(t.value);
      if (arg.length !== 1 || arg[0].kind !== T.Ident) {
        throw new MacroError(`macro '${m.name}': parameter '${t.value}' is used after '.' or '::' and needs a single name as its argument`, at);
      }
      out.push(arg[0]);
    } else if (t.kind === T.Ident && !member && byName.has(t.value)) {
      const { arg, raw } = byName.get(t.value);
      if (raw || arg.length === 1) out.push(...arg);
      else out.push(here({ kind: T.Op, value: '(' }), ...arg, here({ kind: T.Op, value: ')' }));
    } else if (t.kind === T.Ident && !member && renamed.has(t.value)) {
      out.push({ ...here(t), value: `${t.value}__m${id}` });
    } else out.push(here(t));
  }
  if (stmtPos) return out;
  return [here({ kind: T.Op, value: '(' }), here({ kind: T.Op, value: '{' }), ...out, here({ kind: T.Op, value: '}' }), here({ kind: T.Op, value: ')' })];
}

function expand(toks, macros, depth) {
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const m = t.kind === T.Ident && isOp(toks[i + 1], '!') && isOp(toks[i + 2], '(') ? macros.get(t.value) : null;
    if (!m) { out.push(t); continue; }
    if (depth >= MAX_EXPANSION_DEPTH) throw new MacroError(`macro '${m.name}' expands too deeply (does it use itself?)`, t);
    const close = matching(toks, i + 2);
    const args = splitArgs(toks, i + 3, close);
    // Statement position: the previous token ends a statement and the use is followed by `;`.
    const prev = out[out.length - 1];
    const stmtPos = (!prev || isOp(prev, ';') || isOp(prev, '{') || isOp(prev, '}')) && isOp(toks[close + 1], ';');
    const body = instantiate(m, args.map((a) => expand(a, macros, depth + 1)), t, stmtPos);
    out.push(...expand(body, macros, depth + 1));
    if (out.length > MAX_TOKENS) throw new MacroError('macro expansion is too large', t);
    i = close;
    // The use's own `;` is dropped when the expansion already ends a statement.
    const last = body[body.length - 1];
    if (stmtPos && last && (isOp(last, ';') || isOp(last, '}'))) i = close + 1;
  }
  return out;
}

// `table` is the file's macro table. The first call (the file's own tokens) fills it from the
// definitions found there; later calls (the holes of an interpolated string) only use it.
export function expandMacros(toks, table = new Map()) {
  let use = table;
  if (toks.some((t) => t.kind === T.Ident && t.value === 'macro')) {
    const { macros, rest } = collect(toks);
    for (const [k, v] of macros) table.set(k, v);
    toks = rest;
    use = table;
  }
  if (use.size === 0) return toks;
  return expand(toks, use, 0);
}

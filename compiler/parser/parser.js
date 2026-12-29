// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { lex, LexError } from '../lexer/lexer.js';
import { T } from '../lexer/tokens.js';

export class ParseError extends Error {
  constructor(message, tok) {
    super(`${tok.line}:${tok.col}: ${message}`);
    this.line = tok.line;
    this.col = tok.col;
    this.code = 'E0400';
  }
}

// Keywords that open a declaration rather than an expression.
const DECL_KEYWORDS = new Set(['comptime', 'const', 'fn', 'struct', 'enum', 'trait', 'impl', 'import', 'module', 'pub']);
const MAX_DEPTH = 1024;
const MAX_INTERP_DEPTH = 64;
const node = (type, tok, props) => ({ type, line: tok.line, col: tok.col, ...props });

// Edits between two names, counting a swapped pair as one (optimal string alignment). Shared
// with the module loader, which suggests the export a reader probably meant.
export function editDistance(a, b) {
  a = String(a); b = String(b);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// True when `a` is one or two edits from `b`. Used only to name the keyword a reader
// probably meant, so the length cap keeps it cheap.
function nearWord(a, b, maxDist = 0) {
  a = String(a); b = String(b);
  if (a === b || Math.abs(a.length - b.length) > 2) return false;
  return editDistance(a, b) <= (maxDist || (b.length <= 3 ? 1 : 2));
}

// The keyword a misspelt word at the start of a declaration most likely meant.
function nearKeyword(word, keywords, minLen = 0, maxDist = 0) {
  return [...keywords].filter((k) => k.length >= minLen && nearWord(word, k, maxDist)).sort((x, y) => x.length - y.length || x.localeCompare(y));
}

// Binary operator binding power. Higher binds tighter. `??` is right-associative.
const BIN = {
  '??': 1, '||': 2, '&&': 3,
  '==': 4, '!=': 4,
  '<': 5, '>': 5, '<=': 5, '>=': 5,
  '|': 6, '^': 7, '&': 8, '<<': 9, '>>': 9,
  '+': 10, '-': 10, '*': 11, '/': 11, '%': 11,
};
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=']);
const BLOCKISH = new Set(['If', 'Match', 'Block', 'UnsafeBlock', 'AtomicBlock']);

import { expandMacros, MacroError } from './macros.js';

class Parser {
  constructor(src, toks = null) {
    this.toks = toks ?? lex(src);
    // Scan before recursive descent so hostile delimiter nesting fails even when the
    // parser is used directly on a host with a small JavaScript stack.
    let nesting = 0;
    for (const token of this.toks) {
      if (token.kind !== T.Op) continue;
      if (['(', '[', '{'].includes(token.value) && ++nesting > MAX_DEPTH) {
        throw new ParseError(`${token.value === '{' ? 'statement' : 'expression'} nested too deeply`, token);
      }
      if ([')', ']', '}'].includes(token.value)) nesting--;
    }
    this.p = 0;
    this.depths = new Map();
  }

  nested(kind, parse) {
    const depth = (this.depths.get(kind) ?? 0) + 1;
    if (depth > MAX_DEPTH) throw new ParseError(`${kind === 'block' ? 'statement' : 'expression'} nested too deeply`, this.tok);
    this.depths.set(kind, depth);
    try { return parse(); } finally { this.depths.set(kind, depth - 1); }
  }

  // ---- token helpers ----
  get tok() { return this.toks[this.p]; }
  peekTok(n = 1) { return this.toks[Math.min(this.p + n, this.toks.length - 1)]; }
  next() { const t = this.tok; if (t.kind !== T.EOF) this.p++; return t; }
  isOp(v) { return this.tok.kind === T.Op && this.tok.value === v; }
  isKw(v) { return this.tok.kind === T.Keyword && this.tok.value === v; }
  eatOp(v) { if (this.isOp(v)) { this.p++; return true; } return false; }
  eatKw(v) { if (this.isKw(v)) { this.p++; return true; } return false; }
  expectOp(v) {
    if (!this.isOp(v)) throw new ParseError(`expected '${v}', found ${this.describe()}${this.reservedNote()}`, this.tok);
    return this.next();
  }
  expectKw(v) {
    if (!this.isKw(v)) {
      const near = this.tok.kind === T.Ident && nearWord(this.tok.value, v) ? ` (did you mean '${v}'?)` : '';
      throw new ParseError(`expected '${v}', found ${this.describe()}${near}`, this.tok);
    }
    return this.next();
  }
  ident() {
    if (this.tok.kind !== T.Ident) {
      const hint = this.tok.kind === T.Keyword ? ` (${this.describe()} is a reserved word and cannot be used as a name)` : '';
      throw new ParseError(`expected identifier, found ${this.describe()}${hint}`, this.tok);
    }
    return this.next();
  }

  // A name after `::`. A keyword is allowed there, because words like `require` are only
  // keywords on their own: `testing::require` is a call, not a contract clause.
  segment() {
    if (this.tok.kind === T.Ident || this.tok.kind === T.Keyword) return this.next().value;
    throw new ParseError(`expected identifier, found ${this.describe()}`, this.tok);
  }
  describe() {
    const t = this.tok;
    return t.kind === T.EOF ? 'end of file' : `'${String(t.value)}'`;
  }
  // `ref`, `seal`, `where` and the tokens `@`, `#`, `...` are reserved for later and mean nothing
  // yet (docs/GRAMMAR.md). Wherever one turns up where it cannot be used, say so, the same way.
  reservedNote() {
    const t = this.tok;
    const reserved = (t.kind === T.Keyword && (t.value === 'ref' || t.value === 'seal' || t.value === 'where')) ||
      (t.kind === T.Op && (t.value === '@' || t.value === '#' || t.value === '...'));
    return reserved ? ` ('${t.value}' is reserved for later and has no meaning yet)` : '';
  }
  // Nested generics end in `>>`; split it so `Vec<Vec<int32>>` parses.
  expectGt() {
    if (this.isOp('>>')) { this.toks[this.p] = { ...this.tok, value: '>' }; return; }
    // `Vec<int32>= x` and `Vec<Vec<int32>>= x` lex as `>=` and `>>=`; give back the `=`.
    if (this.isOp('>=') || this.isOp('>>=')) { this.toks[this.p] = { ...this.tok, value: this.tok.value.slice(1), col: this.tok.col + 1 }; return; }
    this.expectOp('>');
  }

  // `"total {a + b}"`: each hole is parsed as an ordinary expression, from the position it
  // sits at in the file, so an error inside one points at the right column.
  interp(t) {
    const parts = t.parts.map((p) => {
      if (p.text !== undefined) return { kind: 'text', value: p.text };
      let holeToks = lex(p.expr, { line: p.line, col: p.col });
      try { holeToks = expandMacros(holeToks, this.macros ?? new Map()); } catch (err) {
        if (err instanceof MacroError) throw new ParseError(`in this interpolation: ${err.message.replace(/^\d+:\d+: /, '')}`, err);
        throw err;
      }
      const sub = new Parser(p.expr, holeToks);
      sub.macros = this.macros;
      sub.interpDepth = (this.interpDepth ?? 0) + 1;
      if (sub.interpDepth > MAX_INTERP_DEPTH) throw new ParseError('string interpolation nested too deeply', t);
      let e;
      try {
        e = sub.expr();
      } catch (err) {
        // The hole has no end of its own, so "unexpected end of file" would send the reader
        // looking past the string. Say where the trouble is instead.
        if (err instanceof ParseError) {
          const msg = err.message.replace(/^\d+:\d+: /, '');
          throw new ParseError(msg.startsWith('in this interpolation') || msg.startsWith('string interpolation') ? msg : `in this interpolation: ${msg}`, err);
        }
        throw err;
      }
      // A `{` inside a string starts an interpolation hole, so a JSON document pasted into a
      // program lands here, pointing at the `:` after the first key, with nothing said about
      // the brace that caused it. Name the fix in the message.
      if (sub.tok.kind !== T.EOF) throw new ParseError(`unexpected ${sub.describe()} in this interpolation (a '{' in a string starts an interpolation hole; write '{{' for a literal '{')`, sub.tok);
      return { kind: 'expr', expr: e };
    });
    return node('Interp', t, { parts });
  }

  // ---- items ----
  program() {
    const items = [];
    while (this.tok.kind !== T.EOF) items.push(this.item());
    return node('Program', this.toks[0], { items });
  }

  item() {
    const start = this.tok;
    const pub = this.eatKw('pub');
    // `export fn` marks a function the wasm backend exposes to the host. `export` is only
    // a keyword in front of `fn`, so an identifier called export keeps working elsewhere.
    let exported = false;
    if (this.tok.kind === T.Ident && this.tok.value === 'export' && this.peekTok().kind === T.Keyword && this.peekTok().value === 'fn') {
      this.next();
      exported = true;
    }
    const t = this.tok;
    // `pub` marks what a module offers to others. `impl`, `module` and `import` have no visibility of
    // their own (methods carry their own `pub`), so a `pub` in front would be silently ignored.
    if (pub && t.kind === T.Keyword && (t.value === 'impl' || t.value === 'module' || t.value === 'import')) {
      throw new ParseError(`'pub' cannot be used on ${t.value === 'impl' ? 'an impl block' : t.value === 'module' ? 'a module declaration' : 'an import'}${t.value === 'impl' ? '; write pub on each method inside it' : ''}`, start);
    }
    if (t.kind === T.Keyword) {
      switch (t.value) {
        case 'module': {
          this.next();
          const path = this.modPath();
          this.expectOp(';');
          return node('Module', start, { path });
        }
        case 'import': {
          this.next();
          const path = this.modPath();
          let alias = null;
          if (this.eatKw('as')) alias = this.ident().value;
          this.expectOp(';');
          return node('Import', start, { path, alias });
        }
        case 'extern': {
          this.next();
          const abi = this.tok;
          if (abi.kind !== T.String || abi.parts) throw new ParseError('extern needs a literal ABI name, such as "js"', abi);
          this.next();
          const f = this.fn(start, pub, true);
          f.extern = {abi:abi.value, name:f.name, retOwn:f.retOwn};
          return f;
        }
        case 'async': case 'fn': case 'rule': { const f = this.fn(start, pub); if (exported) f.export = true; return f; }
        case 'struct': return this.struct(start, pub);
        case 'enum': return this.enumDecl(start, pub);
        case 'trait': return this.trait(start, pub);
        case 'impl': return this.impl(start);
        case 'type': {
          this.next();
          const name = this.ident().value;
          this.expectOp('=');
          const ty = this.type();
          this.expectOp(';');
          return node('TypeAlias', start, { pub, name, ty });
        }
        // `comptime const NAME: T = expr;` is a constant whose value is computed while the program
        // is compiled and then baked in as a literal, so it can be used anywhere a literal can.
        case 'comptime': {
          this.next();
          const kw = this.tok;
          if (!kw || kw.value !== 'const') {
            throw new ParseError(`'comptime' marks a constant: write 'comptime const NAME: Type = expression;'`, kw ?? t);
          }
          this.next();
          const name = this.ident().value;
          this.expectOp(':');
          const ty = this.type();
          this.expectOp('=');
          const value = this.expr();
          this.expectOp(';');
          return node('Const', start, { pub, name, ty, value, comptime: true });
        }
        case 'var': case 'const': {
          const mutable=t.value==='var';
          this.next();
          const name = this.ident().value;
          this.expectOp(':');
          const ty = this.type();
          this.expectOp('=');
          const value = this.expr();
          this.expectOp(';');
          return node(mutable?'GlobalVar':'Const', start, { pub, name, ty, value });
        }
      }
    }
    const near = t.kind === T.Ident ? nearKeyword(t.value, ITEM_START) : [];
    const hint = near.length ? ` (did you mean '${near[0]}'?)` : '';
    throw new ParseError(`expected a declaration, found ${this.describe()}${this.reservedNote()}${hint}`, t);
  }

  modPath() {
    const parts = [this.ident().value];
    while (this.eatOp('.')) parts.push(this.ident().value);
    return parts;
  }

  // A type name, optionally qualified by a module alias: `Point`, `util::Point`.
  qualifiedName() {
    let name = this.ident().value;
    while (this.isOp('::')) {
      this.next();
      name += '::' + this.ident().value;
    }
    return name;
  }

  generics() {
    const params = [];
    if (!this.eatOp('<')) return params;
    do {
      const name = this.ident().value;
      const bounds = [];
      if (this.eatOp(':')) {
        do bounds.push(this.type()); while (this.eatOp('+'));
      }
      params.push({ name, bounds });
    } while (this.eatOp(','));
    this.expectGt();
    return params;
  }

  fn(start, pub, allowNoBody = false) {
    // `rule name(..) -> T require .. ensure .. { body }` is a function that must carry a contract.
    const isRule = this.isKw('rule');
    if (isRule) this.next();
    const isAsync = !isRule && this.eatKw('async');
    if (!isRule) this.expectKw('fn');
    const name = this.ident().value;
    const generics = this.generics();
    this.expectOp('(');
    const params = [];
    while (!this.isOp(')')) {
      const pt = this.tok;
      if (this.isOp('&')) {
        // `&self` and `&mut self` are the only parameters that may omit their type.
        this.next();
        const refMut = this.eatKw('mut');
        const who = this.ident();
        if (who.value !== 'self') throw new ParseError("only 'self' can be taken by reference without a type", who);
        params.push({ name: 'self', mut: false, ty: null, ref: true, refMut });
        if (!this.eatOp(',')) break;
        continue;
      }
      // `borrowed name: T` - the callee may read the argument but may not keep it. The keyword is
      // the one an extern result already uses for the same question (who owns this), and it is a
      // modifier only when a parameter name follows it, so `fn f(borrowed: string)` still declares
      // a parameter called `borrowed`.
      const after = this.peekTok(1);
      const borrowMod = (this.tok.kind === T.Ident || this.tok.kind === T.Keyword) && this.tok.value === 'borrowed'
        && (after.kind === T.Ident || (after.kind === T.Keyword && after.value === 'mut'));
      if (borrowMod) this.next();
      const mut = this.eatKw('mut');
      const pname = this.ident().value;
      // `self` may omit its type inside impl and trait bodies.
      const ty = this.eatOp(':') ? this.type() : null;
      if (!ty && pname !== 'self') throw new ParseError(`parameter '${pname}' needs a type`, pt);
      // `name: T = literal` - a caller may leave this argument out. The value is checked in the
      // checker, which keeps it with the declaration rather than with any one call.
      const def = ty && this.eatOp('=') ? this.expr() : null;
      // `borrowed name: T` and `name: T = literal` are independent modifiers on one parameter, so the
      // node carries both.
      params.push({ name: pname, mut, ty, borrowed: borrowMod, def });
      if (!this.eatOp(',')) break;
    }
    this.expectOp(')');
    // An extern "C" declaration says which side owns a string result: `owned` (the C side
    // allocated it with the C allocator and Ruu frees it) or `borrowed` (the C side keeps it and
    // Ruu copies the bytes). Nothing else takes the modifier, and there is no default - a string
    // result that says neither is refused at the check, because guessing is how a borrowed pointer
    // came to be freed.
    let retOwn = null;
    let ret = null;
    if (this.eatOp('->')) {
      if (allowNoBody && (this.tok.kind === T.Keyword || this.tok.kind === T.Ident) && (this.tok.value === 'owned' || this.tok.value === 'borrowed')) { retOwn = this.tok.value; this.next(); }
      ret = this.type();
    }
    // Contracts sit between the signature and the body so they read as part of it.
    const requires = [], ensures = [];
    for (;;) {
      if (this.eatKw('require')) requires.push(this.expr(true));
      else if (this.eatKw('ensure')) ensures.push(this.expr(true));
      else break;
    }
    if (isRule && !requires.length && !ensures.length) throw new ParseError(`rule '${name}' needs at least one require or ensure clause`, start);
    let body = null;
    if (allowNoBody && this.eatOp(';')) body = null;
    else body = this.block();
    return node('Fn', start, { pub, isAsync, isRule, name, generics, params, ret, retOwn, requires, ensures, body });
  }

  struct(start, pub) {
    this.expectKw('struct');
    const name = this.ident().value;
    const generics = this.generics();
    this.expectOp('{');
    const fields = [], invariants = [];
    while (!this.isOp('}')) {
      if (this.eatKw('invariant')) {
        invariants.push(this.expr(true));
      } else {
        const fpub = this.eatKw('pub');
        const fname = this.ident().value;
        this.expectOp(':');
        const fty = this.type();
        // `name: T = literal` declares a default that a struct literal may omit. It is parsed
        // here and checked in the checker, which keeps the default with the type rather than
        // with any one literal.
        const def = this.eatOp('=') ? this.expr() : null;
        fields.push({ pub: fpub, name: fname, ty: fty, def });
      }
      if (!this.eatOp(',') && !this.eatOp(';')) break;
    }
    this.expectOp('}');
    return node('Struct', start, { pub, name, generics, fields, invariants });
  }

  enumDecl(start, pub) {
    this.expectKw('enum');
    const name = this.ident().value;
    const generics = this.generics();
    this.expectOp('{');
    const variants = [];
    while (!this.isOp('}')) {
      const vname = this.ident().value;
      const fields = [];
      if (this.eatOp('(')) {
        while (!this.isOp(')')) {
          fields.push(this.type());
          if (!this.eatOp(',')) break;
        }
        this.expectOp(')');
      }
      variants.push({ name: vname, fields });
      if (!this.eatOp(',')) break;
    }
    this.expectOp('}');
    return node('Enum', start, { pub, name, generics, variants });
  }

  trait(start, pub) {
    this.expectKw('trait');
    const name = this.ident().value;
    const generics = this.generics();
    this.expectOp('{');
    const methods = [];
    while (!this.isOp('}')) methods.push(this.fn(this.tok, false, true));
    this.expectOp('}');
    return node('Trait', start, { pub, name, generics, methods });
  }

  impl(start) {
    this.expectKw('impl');
    const generics = this.generics();
    let target = this.type();
    let trait = null;
    if (this.eatKw('for')) { trait = target; target = this.type(); }
    this.expectOp('{');
    const methods = [];
    const consts = [];
    while (!this.isOp('}')) {
      const s = this.tok;
      const pub = this.eatKw('pub');
      // A CONSTANT BELONGS TO THE TYPE, so it is declared beside the methods rather than beside the
      // type. `pub` means here what it means on a method: readable from another module.
      if (this.tok.kind === T.Keyword && this.tok.value === 'const') { consts.push(this.constDecl(s, pub)); continue; }
      methods.push(this.fn(s, pub));
    }
    this.expectOp('}');
    return node('Impl', start, { generics, trait, target, methods, consts });
  }

  // `const NAME: Type = value;` - the same declaration a module carries, in the place a type
  // carries it.
  constDecl(start, pub) {
    this.expectKw('const');
    const name = this.ident().value;
    this.expectOp(':');
    const ty = this.type();
    this.expectOp('=');
    const value = this.expr();
    this.expectOp(';');
    return node('Const', start, { pub, name, ty, value });
  }

  // ---- types ----
  type() {
    return this.nested('type', () => this.typeInner());
  }

  typeInner() {
    const t = this.tok;
    if (this.eatOp('?')) return node('OptionalType', t, { inner: this.type() });
    if (this.eatOp('&')) {
      const mut = this.eatKw('mut');
      return node('RefType', t, { mut, inner: this.type() });
    }
    if (this.eatOp('[')) {
      const elem = this.type();
      let len = null;
      if (this.eatOp(';')) {
        const n = this.tok;
        if (n.kind !== T.Int) throw new ParseError('array length must be an integer literal', n);
        len = this.next().value;
      }
      this.expectOp(']');
      return node('ArrayType', t, { elem, len });
    }
    if (this.eatOp('(')) {
      const elems = [];
      while (!this.isOp(')')) {
        elems.push(this.type());
        if (!this.eatOp(',')) break;
      }
      this.expectOp(')');
      return node('TupleType', t, { elems });
    }
    if (this.eatKw('fn')) {
      this.expectOp('(');
      const params = [];
      while (!this.isOp(')')) {
        params.push(this.type());
        if (!this.eatOp(',')) break;
      }
      this.expectOp(')');
      const ret = this.eatOp('->') ? this.type() : null;
      return node('FnType', t, { params, ret });
    }
    if (this.eatKw('dyn')) {
      // `dyn Shape` is a trait object: a value of any type implementing Shape.
      const dname = this.qualifiedName();
      return node('DynType', t, { name: dname });
    }
    const name = this.qualifiedName();
    const args = [];
    if (this.eatOp('<')) {
      do args.push(this.type()); while (this.eatOp(','));
      this.expectGt();
    }
    // `bytes(len)`: a C buffer return whose length the library writes through a named
    // `&mut int64` parameter. Only an extern "C" return may carry it, where the checker refuses
    // it anywhere else; a bare `bytes` return is refused too, because a char* carries no length.
    // `cstr`: one NUL-terminated `const char*` parameter, the C side's own string shape. Only an
    // extern "C" parameter may be one; the checker refuses it anywhere else, so it never becomes
    // something a program can hold.
    if (name === 'cstr') return node('CStrType', t, {});
    if (name === 'bytes' && this.eatOp('(')) {
      const len = this.ident().value;
      this.expectOp(')');
      return node('CBytesType', t, { len });
    }
    return node('NamedType', t, { name, args });
  }

  // ---- statements ----
  block() {
    return this.nested('block', () => this.blockInner());
  }

  blockInner() {
    const start = this.expectOp('{');
    const stmts = [];
    let tail = null;
    while (!this.isOp('}')) {
      if (this.tok.kind === T.EOF) throw new ParseError('unterminated block', start);
      const before = this.p;
      let s;
      try { s = this.stmt(); } catch (e) {
        // In recovery mode (parseRecover) a bad statement does not abandon the whole body:
        // record it, skip to the end of that statement, and keep going.
        if (!this.errors || !(e instanceof ParseError)) throw e;
        this.errors.push(e);
        this.skipStatement(before);
        continue;
      }
      if (s.type === 'TailExpr') { tail = s.expr; break; }
      stmts.push(s);
    }
    this.expectOp('}');
    return node('Block', start, { stmts, tail });
  }

  // Recovery only: skip the rest of the statement that just failed, stopping at the ';' that
  // ends it or at the '}' that closes the enclosing block (which the caller must consume).
  skipStatement(from) {
    if (this.p === from) this.next();
    let depth = 0;
    while (this.tok.kind !== T.EOF) {
      const t = this.tok;
      if (t.kind === T.Op) {
        if (t.value === '{' || t.value === '(' || t.value === '[') depth++;
        else if (t.value === '}' || t.value === ')' || t.value === ']') {
          if (depth === 0) return;
          depth--;
        } else if (t.value === ';' && depth === 0) { this.next(); return; }
      }
      this.next();
    }
  }

  // The `(a, b, _)` part of `let (a, b, _) = pair();`.
  tupleBindingPattern() {
    const t = this.expectOp('(');
    const elems = [];
    while (!this.isOp(')')) {
      const id = this.tok;
      if (id.kind === T.Ident && id.value === '_') {
        this.next();
        elems.push(node('WildcardPattern', id, {}));
      } else {
        const name = this.ident();
        elems.push(node('BindingPattern', name, { name: name.value }));
      }
      if (!this.eatOp(',')) break;
    }
    this.expectOp(')');
    return node('TuplePattern', t, { elems });
  }

  stmt() {
    const t = this.tok;
    if (t.kind === T.Keyword) {
      switch (t.value) {
        case 'shield': {
          // `shield let k: secret = ...;` marks a binding the checker will not let you copy.
          this.next();
          if (!this.isKw('let') && !this.isKw('var')) throw new ParseError(`expected 'let' or 'var' after 'shield', found ${this.describe()}`, this.tok);
          const inner = this.stmt();
          inner.shield = true;
          inner.line = t.line; inner.col = t.col;
          return inner;
        }
        case 'let': case 'var': {
          this.next();
          const mutable = t.value === 'var';
          // `let (n, s) = pair();` takes a tuple apart; only names and `_` are allowed.
          if (this.isOp('(')) {
            const pattern = this.tupleBindingPattern();
            let init = null;
            if (this.eatOp('=')) init = this.expr();
            this.expectOp(';');
            return node('Let', t, { mutable, pattern, name: null, ty: null, init });
          }
          const name = this.ident().value;
          const ty = this.eatOp(':') ? this.type() : null;
          let init = null;
          if (this.eatOp('=')) init = this.expr();
          this.expectOp(';');
          return node('Let', t, { mutable, name, ty, init });
        }
        case 'return': {
          this.next();
          const value = this.isOp(';') ? null : this.expr();
          this.expectOp(';');
          return node('Return', t, { value });
        }
        case 'break': case 'continue':
          this.next(); this.expectOp(';');
          return node(t.value === 'break' ? 'Break' : 'Continue', t, {});
        case 'while': {
          this.next();
          const cond = this.expr(true);
          return node('While', t, { cond, body: this.block() });
        }
        case 'loop':
          this.next();
          return node('Loop', t, { body: this.block() });
        case 'for': {
          this.next();
          const name = this.ident().value;
          this.expectKw('in');
          const iter = this.expr(true);
          return node('For', t, { name, iter, body: this.block() });
        }
        case 'assert': case 'verify': {
          this.next();
          const cond = this.expr();
          let message = null;
          if (this.eatOp(',')) message = this.expr();
          this.expectOp(';');
          return node(t.value === 'assert' ? 'Assert' : 'Verify', t, { cond, message });
        }
      }
    }
    // A block-like expression at the start of a statement ends the statement, so the next
    // line's `*p = 1;`, `-x;` or `(a, b)` is not read as a binary operator or a call on it.
    // A `.`, `?.` or `?` right after it still continues the expression.
    const blockStart = (t.kind === T.Keyword && ['if', 'match', 'unsafe', 'atomic'].includes(t.value)) || (t.kind === T.Op && t.value === '{');
    if (blockStart) {
      const p0 = this.p;
      const head = this.primary();
      if (!(this.isOp('.') || this.isOp('?.') || this.isOp('?'))) {
        if (this.eatOp(';')) return node('ExprStmt', t, { expr: head });
        if (this.isOp('}')) return { type: 'TailExpr', expr: head };
        return node('ExprStmt', t, { expr: head });
      }
      this.p = p0; // a postfix follows: parse the whole thing as one expression
    }
    const e = this.expr();
    if (this.eatOp(';')) return node('ExprStmt', t, { expr: e });
    if (this.isOp('}')) return { type: 'TailExpr', expr: e };
    if (BLOCKISH.has(e.type)) return node('ExprStmt', t, { expr: e });
    // `retturn x;` reads as the expression statement `retturn` followed by `x`. When the
    // expression is a single bare name that is one or two edits from a statement keyword,
    // name the keyword instead of complaining about a missing ';'.
    if (e.type === 'Path' && e.segments?.length === 1) {
      // Only keywords of four letters or more: a three-letter name like `foo` is close to
      // `for` and a name at the start of a statement is legal, so that guess would be noise.
      const near = nearKeyword(e.segments[0], STMT_KW, 4, 1);
      if (near.length) throw new ParseError(`unknown statement '${e.segments[0]}' (did you mean '${near[0]}'?)`, t);
    }
    throw new ParseError(`expected ';', found ${this.describe()}`, this.tok);
  }

  // ---- expressions ----
  // noStruct stops `Name {` from being read as a struct literal where a block
  // follows (conditions, scrutinees, loop headers).
  expr(noStruct = false) {
    return this.nested('expr', () => this.exprInner(noStruct));
  }

  exprInner(noStruct) {
    const prev = this.noStruct;
    this.noStruct = noStruct;
    try { return this.assignment(); } finally { this.noStruct = prev; }
  }

  assignment() {
    return this.nested('assignment', () => this.assignmentInner());
  }

  assignmentInner() {
    const lhs = this.range();
    if (this.tok.kind === T.Op && ASSIGN.has(this.tok.value)) {
      const op = this.next();
      const value = this.assignment();
      return node('Assign', op, { op: op.value, target: lhs, value });
    }
    return lhs;
  }

  range() {
    const lhs = this.binary(1);
    if (this.isOp('..') || this.isOp('..=')) {
      const op = this.next();
      const hi = this.binary(1);
      return node('Range', op, { inclusive: op.value === '..=', lo: lhs, hi });
    }
    return lhs;
  }

  binary(minPrec) {
    return this.nested('binary', () => this.binaryInner(minPrec));
  }

  binaryInner(minPrec) {
    let lhs = this.cast();
    for (;;) {
      const t = this.tok;
      const prec = t.kind === T.Op ? BIN[t.value] : undefined;
      if (prec === undefined || prec < minPrec) return lhs;
      this.next();
      const rhs = this.binary(t.value === '??' ? prec : prec + 1);
      lhs = node('Binary', t, { op: t.value, left: lhs, right: rhs });
    }
  }

  cast() {
    let e = this.unary();
    while (this.isKw('as')) {
      const t = this.next();
      e = node('Cast', t, { expr: e, ty: this.type() });
    }
    return e;
  }

  unary() {
    return this.nested('unary', () => this.unaryInner());
  }

  unaryInner() {
    const t = this.tok;
    if (t.kind === T.Op && (t.value === '-' || t.value === '!' || t.value === '~' || t.value === '*')) {
      this.next();
      return node('Unary', t, { op: t.value, operand: this.unary() });
    }
    if (this.isOp('&')) {
      this.next();
      const mut = this.eatKw('mut');
      return node('Borrow', t, { mut, operand: this.unary() });
    }
    if (this.isKw('await')) {
      this.next();
      return node('Await', t, { operand: this.unary() });
    }
    return this.postfix();
  }

  postfix() {
    let e = this.primary();
    for (;;) {
      const t = this.tok;
      if (this.eatOp('(')) {
        const callee = e;
        const args = this.args(')');
        // `core::unwrap(x)` reads the value inside an optional and traps on none. It is the
        // unwrapping `?` without the early return, for code that cannot return an optional.
        if (callee.type === 'Path' && callee.segments.length === 2 && callee.segments[0] === 'core'
            && callee.segments[1] === 'unwrap' && args.length === 1) e = node('Try', t, { operand: args[0], trap: true });
        else e = node('Call', t, { callee, args });
      } else if (this.eatOp('[')) {
        const index = this.expr();
        this.expectOp(']');
        e = node('Index', t, { object: e, index });
      } else if (this.eatOp('.')) {
        const n = this.tok;
        const name = n.kind === T.Int ? String(this.next().value) : this.ident().value;
        e = node('Field', t, { object: e, name });
      } else if (this.eatOp('?.')) {
        const n = this.tok;
        const name = n.kind === T.Int ? String(this.next().value) : this.ident().value;
        e = node('OptionalField', t, { object: e, name });
        // `?.name(args)` is an optional method call: the Call below wraps this node.
      } else if (this.eatOp('?')) {
        e = node('Try', t, { operand: e });
      } else return e;
    }
  }

  args(close) {
    const out = [];
    while (!this.isOp(close)) {
      // `name = expr` in an argument list is a named argument, and the parser decides only that.
      // It resolves nothing: the callee here is an expression, not a signature, so whether the
      // name is a parameter is the checker's question (E0240). The lexer gives `==` as one token,
      // so a comparison in an argument is untouched.
      const t = this.tok;
      const next = this.peekTok(1);
      if (t.kind === T.Ident && next.kind === T.Op && next.value === '=') {
        this.next(); this.next();
        out.push(node('NamedArg', t, { name: t.value, value: this.expr() }));
      } else {
        out.push(this.expr());
      }
      if (!this.eatOp(',')) break;
    }
    this.expectOp(close);
    return out;
  }

  primary() {
    const t = this.tok;
    switch (t.kind) {
      case T.Int: this.next(); return node('IntLit', t, { value: t.value });
      case T.Float: this.next(); return node('FloatLit', t, { value: t.value });
      case T.Decimal: this.next(); return node('DecimalLit', t, { value: t.value });
      case T.String: {
        this.next();
        return t.parts ? this.interp(t) : node('StringLit', t, { value: t.value });
      }
      case T.Ident: return this.pathOrStruct();
      case T.Keyword: return this.keywordExpr(t);
      case T.Op: break;
      default: throw new ParseError(`unexpected ${this.describe()}${this.reservedNote()}`, t);
    }
    if (t.value === '(') {
      this.next();
      if (this.eatOp(')')) return node('TupleLit', t, { elems: [] });
      const first = this.expr();
      if (this.eatOp(',')) {
        const elems = [first];
        while (!this.isOp(')')) {
          elems.push(this.expr());
          if (!this.eatOp(',')) break;
        }
        this.expectOp(')');
        return node('TupleLit', t, { elems });
      }
      this.expectOp(')');
      return node('Paren', t, { expr: first });
    }
    if (t.value === '[') {
      this.next();
      return node('ArrayLit', t, { elems: this.args(']') });
    }
    if (t.value === '{') return this.block();
    if (t.value === '|' || t.value === '||') return this.closure();
    throw new ParseError(`unexpected ${this.describe()}${this.reservedNote()}`, t);
  }

  keywordExpr(t) {
    switch (t.value) {
      case 'true': case 'false': this.next(); return node('BoolLit', t, { value: t.value === 'true' });
      case 'none': this.next(); return node('NoneLit', t, {});
      case 'if': return this.ifExpr();
      case 'match': return this.matchExpr();
      case 'unsafe': this.next(); return node('UnsafeBlock', t, { body: this.block() });
      case 'atomic': this.next(); return node('AtomicBlock', t, { body: this.block() });
      case 'old': {
        // old(expr) is only meaningful inside `ensure`; the checker enforces that.
        this.next(); this.expectOp('(');
        const e = this.expr();
        this.expectOp(')');
        return node('Old', t, { expr: e });
      }
      case 'move':
        this.next();
        return this.closure(true);
    }
    if (t.value === 'return' || t.value === 'break' || t.value === 'continue') {
      throw new ParseError(`'${t.value}' is a statement, not a value: inside an expression such as a match arm, write it in a block, as in { ${t.value}${t.value === 'return' ? ' value' : ''}; }`, t);
    }
    // These start a declaration, which belongs at the top level: saying so beats
    // "unexpected keyword 'const'" when the reader put it inside a function.
    if (DECL_KEYWORDS.has(t.value)) {
      throw new ParseError(`'${t.value}' starts a declaration, which goes at the top level, not inside a function or an expression`, t);
    }
    throw new ParseError(`unexpected keyword '${t.value}'${this.reservedNote()}`, t);
  }

  ifExpr() {
    return this.nested('ifExpr', () => this.ifExprInner());
  }

  ifExprInner() {
    const t = this.expectKw('if');
    const cond = this.expr(true);
    const then = this.block();
    let otherwise = null;
    if (this.eatKw('else')) otherwise = this.isKw('if') ? this.ifExpr() : this.block();
    return node('If', t, { cond, then, otherwise });
  }

  matchExpr() {
    const t = this.expectKw('match');
    const scrutinee = this.expr(true);
    this.expectOp('{');
    const arms = [];
    while (!this.isOp('}')) {
      const at = this.tok;
      const pattern = this.pattern();
      const guard = this.eatKw('if') ? this.expr() : null;
      this.expectOp('=>');
      // A body that starts with `{` is a block. Taking it through expr() would let the
      // postfix parser read the next arm's `(` as a call on the block.
      const body = this.isOp('{') ? this.block() : this.expr();
      arms.push(node('Arm', at, { pattern, guard, body }));
      if (!this.eatOp(',') && !BLOCKISH.has(body.type)) break;
    }
    this.expectOp('}');
    return node('Match', t, { scrutinee, arms });
  }

  closure(isMove = false) {
    const t = this.tok;
    const params = [];
    if (this.eatOp('||')) { /* no params */ } else {
      this.expectOp('|');
      while (!this.isOp('|')) {
        const name = this.ident().value;
        const ty = this.eatOp(':') ? this.type() : null;
        params.push({ name, ty });
        if (!this.eatOp(',')) break;
      }
      this.expectOp('|');
    }
    const ret = this.eatOp('->') ? this.type() : null;
    const body = ret ? this.block() : this.expr();
    return node('Closure', t, { isMove, params, ret, body });
  }

  pathOrStruct() {
    const t = this.tok;
    const segs = [this.ident().value];
    while (this.isOp('::')) {
      this.next();
      if (this.isOp('<')) { // turbofish: f::<int32>(x)
        this.next();
        const targs = [];
        do targs.push(this.type()); while (this.eatOp(','));
        this.expectGt();
        return this.finishPath(t, segs, targs);
      }
      segs.push(this.segment());
    }
    return this.finishPath(t, segs, []);
  }

  finishPath(t, segs, targs) {
    const isTypeName = /^[A-Z]/.test(segs[segs.length - 1]);
    if (!this.noStruct && isTypeName && this.isOp('{')) {
      this.next();
      const fields = [];
      while (!this.isOp('}')) {
        const ft = this.tok;
        const name = this.ident().value;
        // `Point { x, y }` shorthand.
        const value = this.eatOp(':') ? this.expr() : node('Path', ft, { segments: [name], typeArgs: [] });
        fields.push({ name, value });
        if (!this.eatOp(',')) break;
      }
      this.expectOp('}');
      return node('StructLit', t, { path: segs, fields, typeArgs: targs });
    }
    return node('Path', t, { segments: segs, typeArgs: targs });
  }

  // ---- patterns ----
  pattern() {
    return this.nested('pattern', () => this.patternInner());
  }

  patternInner() {
    const t = this.tok;
    const first = this.patternAtom();
    if (!this.isOp('|')) return first;
    const alts = [first];
    while (this.eatOp('|')) alts.push(this.patternAtom());
    return node('OrPattern', t, { alts });
  }

  patternAtom() {
    const t = this.tok;
    if (t.kind === T.Ident && t.value === '_') { this.next(); return node('WildcardPattern', t, {}); }
    if (t.kind === T.Int || t.kind === T.String || (t.kind === T.Op && t.value === '-')) {
      const lit = this.patLiteral();
      if (this.isOp('..=') || this.isOp('..')) {
        const op = this.next();
        return node('RangePattern', t, { inclusive: op.value === '..=', lo: lit, hi: this.patLiteral() });
      }
      return node('LiteralPattern', t, { value: lit });
    }
    if (t.kind === T.Keyword && (t.value === 'true' || t.value === 'false' || t.value === 'none')) {
      return node('LiteralPattern', t, { value: this.primary() });
    }
    if (this.eatOp('(')) {
      const elems = [];
      while (!this.isOp(')')) {
        elems.push(this.pattern());
        if (!this.eatOp(',')) break;
      }
      this.expectOp(')');
      return node('TuplePattern', t, { elems });
    }
    const segs = [this.ident().value];
    while (this.eatOp('::')) segs.push(this.ident().value);
    const last = segs[segs.length - 1];
    if (this.eatOp('(')) {
      const elems = [];
      while (!this.isOp(')')) {
        elems.push(this.pattern());
        if (!this.eatOp(',')) break;
      }
      this.expectOp(')');
      return node('VariantPattern', t, { path: segs, elems });
    }
    // A bare capitalised or qualified name is a variant; anything else binds.
    if (segs.length > 1 || /^[A-Z]/.test(last)) return node('VariantPattern', t, { path: segs, elems: [] });
    return node('BindingPattern', t, { name: last });
  }

  patLiteral() {
    const t = this.tok;
    if (this.eatOp('-')) {
      const n = this.tok;
      if (n.kind !== T.Int) throw new ParseError('expected integer after "-"', n);
      this.next();
      return node('IntLit', t, { value: -n.value });
    }
    if (t.kind === T.Int) { this.next(); return node('IntLit', t, { value: t.value }); }
    if (t.kind === T.String) {
      if (t.parts) throw new ParseError('a pattern cannot be an interpolated string', t);
      this.next();
      return node('StringLit', t, { value: t.value });
    }
    throw new ParseError(`expected literal pattern, found ${this.describe()}`, t);
  }
}

export function parse(src) {
  let toks = lex(src);
  const macros = new Map();
  try { toks = expandMacros(toks, macros); } catch (e) {
    if (e instanceof MacroError) throw new ParseError(e.message.replace(/^\d+:\d+: /, ''), e);
    throw e;
  }
  const p = new Parser(src, toks);
  p.macros = macros;
  return p.program();
}

// Like parse(), but keeps going after a syntax error: each top-level item is parsed on its
// own, and after a failure the parser skips to the next token that can start an item at
// brace depth 0. Returns { program, items, errors }: `items` holds the items that did parse
// (for partial analysis), `program` is the whole program only when nothing failed, and
// errors are { code, line, col, message }.
// A lexical error cannot be recovered from (the token stream does not exist) and is
// returned alone.
const ITEM_START = new Set(['fn', 'struct', 'enum', 'impl', 'trait', 'import', 'module', 'const', 'pub', 'async', 'rule', 'extern', 'type', 'static', 'unsafe']);
// Keywords that begin a statement; used to name the one a misspelt word probably meant.
const STMT_KW = new Set(['let', 'var', 'if', 'while', 'for', 'loop', 'match', 'return', 'break', 'continue', 'shield', 'unsafe', 'atomic', 'assert', 'verify']);
export function parseRecover(src) {
  const errors = [];
  const toDiag = (e) => ({ code: e.code ?? 'E0400', line: e.line, col: e.col, message: String(e.message).replace(/^\d+:\d+: /, '') });
  let toks;
  const macros = new Map();
  try {
    toks = lex(src);
    toks = expandMacros(toks, macros);
  } catch (e) {
    if (e instanceof LexError || e instanceof MacroError) return { program: null, errors: [toDiag(e)] };
    throw e;
  }
  let p;
  try { p = new Parser(src, toks); } catch (e) {
    if (e instanceof ParseError) return { program: null, errors: [toDiag(e)] };
    throw e;
  }
  p.macros = macros;
  p.errors = errors;
  const items = [];
  while (p.tok.kind !== T.EOF) {
    const startPos = p.p;
    try { items.push(p.item()); } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      errors.push(toDiag(e));
      // Skip forward to an item keyword at depth 0 (relative to where we are now).
      let depth = 0;
      if (p.p === startPos) p.next();
      while (p.tok.kind !== T.EOF) {
        const t = p.tok;
        if (t.kind === T.Op) {
          if (t.value === '{' || t.value === '(' || t.value === '[') depth++;
          else if ((t.value === '}' || t.value === ')' || t.value === ']') && depth > 0) depth--;
        } else if (depth === 0 && t.kind === T.Keyword && ITEM_START.has(t.value) && t.col === 1) break;
        p.next();
      }
    }
  }
  return { program: errors.length ? null : node('Program', toks[0], { items }), items, errors };
}

export function parseExpression(src) {
  const p = new Parser(src);
  const e = p.expr();
  if (p.tok.kind !== T.EOF) throw new ParseError(`unexpected ${p.describe()}`, p.tok);
  return e;
}

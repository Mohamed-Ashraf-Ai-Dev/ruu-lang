// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import { T, KEYWORDS, OPERATORS } from './tokens.js';

export class LexError extends Error {
  constructor(message, line, col) {
    super(`${line}:${col}: ${message}`);
    this.line = line;
    this.col = col;
    this.code = 'E0400';
  }
}

const isDigit = (c) => c >= '0' && c <= '9';
const isIdentStart = (c) => /[A-Za-z_]/.test(c);
const isIdentPart = (c) => /[A-Za-z0-9_]/.test(c);

const ESCAPES = { n: '\n', r: '\r', t: '\t', '0': '\0', '\\': '\\', '"': '"', "'": "'" };
// The rule, in the words the reader gets: a string is UTF-8 text and holds no U+0000, so a literal
// cannot spell one. It is a lexical refusal, the same on every backend, and it is E0400 because the
// SOURCE is wrong - not E-BACKEND, which would say the language allows it and this backend does not.
const NUL_IN_LITERAL = 'a string literal holds a NUL character, and a string is UTF-8 text that holds no U+0000 (use bytes for arbitrary bytes)';

// Scans the whole source up front. Errors are thrown rather than collected:
// a bad token usually makes everything after it meaningless to the parser.
//
// `at` says where the source starts, so a piece lifted out of a larger file (the inside of
// an interpolation) reports positions in the file it came from rather than from column 1.
export function lex(src, at = null, onString = null) {
  // A UTF-8 byte order mark at the start of a file is not part of the program.
  if (!at && src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
  const tokens = [];
  let i = 0, line = at?.line ?? 1, col = at?.col ?? 1;

  const peek = (n = 0) => src[i + n];
  // A number literal must not run straight into letters or digits: `12abc`, `0x1fg`, `0b102`,
  // `1.5e` are mistakes (or a suffix Ruu does not have), not `12` followed by an identifier.
  const noSuffix = (lit, l, c) => {
    if (i >= src.length || !isIdentPart(peek())) return;
    let rest = '';
    for (let j = i; j < src.length && isIdentPart(src[j]); j++) rest += src[j];
    throw new LexError(`invalid number literal '${lit}${rest}': '${rest}' cannot follow a number (put a space or an operator between them)`, l, c);
  };
  const adv = () => {
    const c = src[i++];
    if (c === '\n') { line++; col = 1; } else col++;
    return c;
  };
  const push = (kind, value, l, c) => tokens.push({ kind, value, line: l, col: c });

  while (i < src.length) {
    const c = peek();
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(); continue; }

    if (c === '/' && peek(1) === '/') {
      while (i < src.length && peek() !== '\n') adv();
      continue;
    }
    if (c === '/' && peek(1) === '*') {
      const bl = line, bc = col;
      let depth = 0;
      do {
        if (i >= src.length) throw new LexError('unterminated block comment', bl, bc);
        if (peek() === '/' && peek(1) === '*') { adv(); adv(); depth++; }
        else if (peek() === '*' && peek(1) === '/') { adv(); adv(); depth--; }
        else adv();
      } while (depth > 0);
      continue;
    }

    const sl = line, sc = col;

    if (isIdentStart(c)) {
      let s = '';
      while (i < src.length && isIdentPart(peek())) s += adv();
      push(KEYWORDS.has(s) ? T.Keyword : T.Ident, s, sl, sc);
      continue;
    }

    if (isDigit(c)) {
      let s = '';
      if (c === '0' && (peek(1) === 'x' || peek(1) === 'b')) {
        const hex = peek(1) === 'x';
        adv(); adv();
        const ok = hex ? /[0-9a-fA-F_]/ : /[01_]/;
        while (i < src.length && ok.test(peek())) s += adv();
        const digits = s.replace(/_/g, '');
        if (!digits) throw new LexError('missing digits after radix prefix', sl, sc);
        noSuffix((hex ? '0x' : '0b') + s, sl, sc);
        push(T.Int, BigInt((hex ? '0x' : '0b') + digits), sl, sc);
        continue;
      }
      while (i < src.length && (isDigit(peek()) || peek() === '_')) s += adv();
      let isFrac = false;
      // Right after `.` or `?.` the number is a tuple index, never a float: in `n.0.1` the
      // `0` is an index and `.1` a second one, not the literal `0.1`. Anywhere else (`1.5`,
      // `x + 0.1`, `1..5`) the rules below are unchanged.
      const prev = tokens[tokens.length - 1];
      const afterDot = prev && prev.kind === T.Op && (prev.value === '.' || prev.value === '?.');
      // `1..5` is a range, so a dot only starts a fraction if a digit follows.
      if (!afterDot && peek() === '.' && isDigit(peek(1) ?? '')) {
        isFrac = true;
        s += adv();
        while (i < src.length && (isDigit(peek()) || peek() === '_')) s += adv();
      }
      // Exponent makes it a float: 1e9, 2.5E-3.
      if (!afterDot && (peek() === 'e' || peek() === 'E') &&
          (isDigit(peek(1) ?? '') || ((peek(1) === '+' || peek(1) === '-') && isDigit(peek(2) ?? '')))) {
        isFrac = true;
        s += adv();
        if (peek() === '+' || peek() === '-') s += adv();
        while (i < src.length && isDigit(peek())) s += adv();
      }
      s = s.replace(/_/g, '');
      if (peek() === 'd' && !isIdentPart(peek(1) ?? ' ')) {
        adv();
        push(T.Decimal, s, sl, sc); // kept as text: decimals must never pass through float
      } else {
        noSuffix(s, sl, sc);
        if (isFrac) push(T.Float, Number(s), sl, sc);
        else push(T.Int, BigInt(s), sl, sc); // BigInt so 128-bit literals fit
      }
      continue;
    }

    if (c === '"') {
      const start = i;
      adv();
      let s = '';
      // A string is one token. When it carries `{expr}` holes the token also carries the
      // parts, and the parser turns it into an Interp; the text of each hole is scanned
      // here only far enough to find its closing brace, so a `}` inside a nested string or
      // a struct literal does not end it early.
      const parts = [];
      let holes = false;
      const flush = () => { if (s) { parts.push({ text: s }); s = ''; } };
      const hole = () => {
        let depth = 1, text = '';
        for (;;) {
          if (i >= src.length) throw new LexError('unterminated interpolation in string', sl, sc);
          const ch = peek();
          // A quote may also be written \" inside a hole, as in "{f(\"x\")}": the backslash is
          // dropped and the string inside the hole is the one between the two \" marks.
          if (ch === '"' || (ch === '\\' && peek(1) === '"')) {
            const esc = ch === '\\';
            if (esc) adv();
            text += adv();
            for (;;) {
              if (i >= src.length) throw new LexError('unterminated string', line, col);
              if (esc && peek() === '\\' && peek(1) === '"') { adv(); text += adv(); break; }
              const d = adv();
              text += d;
              if (d === '\\') { if (i >= src.length) throw new LexError('unterminated string', sl, sc); text += adv(); continue; }
              if (d === '"') break;
            }
            continue;
          }
          // Braces inside comments are text, not interpolation delimiters.
          if (ch === '/' && peek(1) === '/') {
            while (i < src.length && peek() !== '\n') text += adv();
            continue;
          }
          if (ch === '/' && peek(1) === '*') {
            const bl = line, bc = col;
            let comments = 1;
            text += adv(); text += adv();
            while (comments) {
              if (i >= src.length) throw new LexError('unterminated block comment', bl, bc);
              if (peek() === '/' && peek(1) === '*') { comments++; text += adv(); text += adv(); }
              else if (peek() === '*' && peek(1) === '/') { comments--; text += adv(); text += adv(); }
              else text += adv();
            }
            continue;
          }
          if (ch === '{') { depth++; text += adv(); continue; }
          if (ch === '}') { depth--; if (depth === 0) { adv(); return text; } text += adv(); continue; }
          text += adv();
        }
      };
      for (;;) {
        if (i >= src.length) throw new LexError('unterminated string', sl, sc);
        if (peek() === '{' && peek(1) === '{') { adv(); adv(); s += '{'; continue; }
        if (peek() === '}' && peek(1) === '}') { adv(); adv(); s += '}'; continue; }
        if (peek() === '{') {
          holes = true;
          flush();
          const hl = line, hc = col;
          adv();
          parts.push({ expr: hole(), line: hl, col: hc + 1 });
          continue;
        }
        const ch = adv();
        if (ch === '"') break;
        if (ch === '\\') {
          const e = adv();
          if (e === '{' || e === '}') { s += e; continue; }
          if (e === 'u' && peek() === '{') {
            adv();
            let h = '';
            while (i < src.length && peek() !== '}') h += adv();
            if (peek() !== '}' || !/^[0-9a-fA-F]{1,6}$/.test(h)) throw new LexError('bad unicode escape', line, col);
            adv();
            const cp = parseInt(h, 16);
            if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new LexError('invalid code point', line, col);
            if (cp === 0) throw new LexError(NUL_IN_LITERAL, line, col);
            s += String.fromCodePoint(cp);
          } else if (e in ESCAPES) {
            // A string is UTF-8 text and holds no U+0000, on every backend: the literal is refused
            // where it is written, before any backend sees it, so the refusal cannot depend on which
            // backend runs. `bytes` is the type for arbitrary bytes.
            if (ESCAPES[e] === '\0') throw new LexError(NUL_IN_LITERAL, line, col);
            s += ESCAPES[e];
          } else throw new LexError(`unknown escape \\${e}`, line, col - 1);
        } else s += ch;
      }
      if (onString) onString(start, i);
      if (!holes) push(T.String, s, sl, sc);
      else { flush(); tokens.push({ kind: T.String, value: null, line: sl, col: sc, parts }); }
      continue;
    }

    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new LexError(`unexpected character '${c}'`, sl, sc);
    for (let k = 0; k < op.length; k++) adv();
    push(T.Op, op, sl, sc);
  }

  push(T.EOF, null, line, col);
  return tokens;
}

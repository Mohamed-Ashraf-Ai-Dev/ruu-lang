// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Which native (std) functions a piece of Ruu source mentions, and which capability each one
// needs. Shared by the dependency auditor and the capability checks.
//
// This is a lexical scan, not a type check: comments and string literals are blanked first so
// a word inside them does not count, and then every `ns::name` that is a known native is
// reported. A program cannot reach a native without writing its name (there is no reflection
// and no eval), so a name that is not mentioned cannot be called. A name that IS mentioned is
// reported even if the code path is dead: the scan answers "may this code use it", which is the
// safe direction for a permission check.

import { lex } from '../lexer/lexer.js';
import { expandMacros } from '../parser/macros.js';
import { T } from '../lexer/tokens.js';

// native name -> capability. A capability is `<area>.<action>` and is what a package declares
// in ruu.json and what the user grants on the command line.
export const CAPABILITY_OF = {
  'fs::read_text': 'fs.read', 'fs::read_bytes': 'fs.read', 'fs::read_range': 'fs.read', 'fs::exists': 'fs.read', 'fs::is_file': 'fs.read',
  'fs::is_dir': 'fs.read', 'fs::size': 'fs.read', 'fs::list_dir': 'fs.read',
  'fs::write_text': 'fs.write', 'fs::write_bytes': 'fs.write', 'fs::append_text': 'fs.write',
  'fs::create_dir': 'fs.write', 'fs::create_dir_all': 'fs.write', 'fs::remove_file': 'fs.write',
  'fs::remove_dir': 'fs.write', 'fs::rename': 'fs.write',
  'io::read_line': 'io.stdin', 'io::read_all': 'io.stdin',
  'io::print': 'io.stdout', 'io::print_line': 'io.stdout', 'io::eprint': 'io.stdout', 'io::eprint_line': 'io.stdout',
  'os::env': 'os.env', 'os::exit': 'os.exit', 'os::args': 'os.args',
  // Starting a child program: a whole program running with this process's own rights.
  'process::run': 'process.spawn', 'process::spawn': 'process.spawn',
  // A library loaded at run time is foreign code, the same capability `extern "C"` needs.
  'ffi::open': 'ffi', 'ffi::sym': 'ffi', 'ffi::close': 'ffi', 'ffi::call_i64': 'ffi', 'ffi::call_f64': 'ffi',
  // Opening a database creates or writes a file (":memory:" aside); the rest of sql::
  // only reaches a file through the handle open hands out.
  'sql::open': 'fs.write',
  'time::now_millis': 'time.clock', 'time::now_unix': 'time.clock', 'time::now_micros': 'time.clock',
  'crypto::random_bytes': 'random', 'crypto::random_secret': 'random',
};
// Pure helpers in the same namespaces (fs::join, fs::basename, fs::dirname) need nothing.

// Namespaces reserved for natives that do not exist yet. Any mention is reported with the
// capability `net.<ns>` so a program that uses one later is already covered.
export const RESERVED_NAMESPACES = { net: 'net.connect', http: 'net.connect', tcp: 'net.connect', udp: 'net.connect', dns: 'net.connect' };

// Replace comments and string/char literals with spaces, keeping line structure.
export function blank(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      let depth = 1; out += '  '; i += 2;
      while (i < n && depth) {
        if (src[i] === '/' && src[i + 1] === '*') { depth++; out += '  '; i += 2; }
        else if (src[i] === '*' && src[i + 1] === '/') { depth--; out += '  '; i += 2; }
        else { out += src[i] === '\n' ? '\n' : ' '; i++; }
      }
      continue;
    }
    if (c === '"') {
      const r = blankString(src, i);
      out += r.text; i = r.i;
      continue;
    }
    out += c; i++;
  }
  return out;
}

// Blanks one string literal that opens at src[i]: the text becomes spaces, but `{expr}`
// interpolation holes are code, so they stay visible to the scan (nested strings inside a
// hole are blanked the same way, and `{{`, `}}` and `\{` are literal braces, not holes).
// Returns { text, i } with i just past the closing quote, preserving length and newlines.
function blankString(src, i) {
  const n = src.length;
  const triple = src.startsWith('"""', i);
  const end = triple ? '"""' : '"';
  let out = ' '.repeat(end.length);
  i += end.length;
  while (i < n && !src.startsWith(end, i)) {
    const ch = src[i];
    if (ch === '\\' && !triple) { out += '  '; i += 2; continue; }
    if (src.startsWith('{{', i) || src.startsWith('}}', i)) { out += '  '; i += 2; continue; }
    if (ch === '{') {
      out += '{'; i++;
      let depth = 1;
      while (i < n && depth > 0) {
        const h = src[i];
        // A quote inside a hole may be written \": the backslash is dropped, and the string
        // then ends at the closing \" (a bare " inside it is just a character). A plain "
        // opener ends at a bare ". Mirrors the lexer's hole scan exactly, so code after the
        // closing quote is never mistaken for string text.
        if (h === '"' || (h === '\\' && !triple && src[i + 1] === '"')) {
          const esc = h === '\\';
          out += ' '; i++;
          if (esc) { out += ' '; i++; }
          for (;;) {
            if (i >= n) break;
            if (esc && src[i] === '\\' && src[i + 1] === '"') { out += '  '; i += 2; break; }
            const d = src[i];
            out += d === '\n' ? '\n' : ' '; i++;
            if (d === '\\') { if (i < n) { out += src[i] === '\n' ? '\n' : ' '; i++; } continue; }
            if (d === '"') break;
          }
          continue;
        }
        if (h === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
        if (h === '/' && src[i + 1] === '*') {
          let cd = 1; out += '  '; i += 2;
          while (i < n && cd) {
            if (src[i] === '/' && src[i + 1] === '*') { cd++; out += '  '; i += 2; }
            else if (src[i] === '*' && src[i + 1] === '/') { cd--; out += '  '; i += 2; }
            else { out += src[i] === '\n' ? '\n' : ' '; i++; }
          }
          continue;
        }
        if (h === '{') depth++;
        if (h === '}') depth--;
        out += h; i++;
      }
      continue;
    }
    out += ch === '\n' ? '\n' : ' '; i++;
  }
  if (i < n) { out += ' '.repeat(end.length); i += end.length; }
  return { text: out, i };
}

// -> { natives: Map(name -> first {line, col}), unsafe: [{line,col}], caps: Map(cap -> [names]) }
export function usedNatives(src) {
  const text = blank(src);
  const natives = new Map();
  const unsafe = [];
  // Whitespace (and blanked comments) may sit around `::`, so `fs :: write_text` and a name
  // split over two lines are the same call. Scan the whole text, not line by line.
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const at = (off) => {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return { line: lo + 1, col: off - starts[lo] + 1 };
  };
  for (const m of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*::\s*([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
    const name = `${m[1]}::${m[2]}`;
    if ((CAPABILITY_OF[name] || RESERVED_NAMESPACES[m[1]]) && !natives.has(name)) natives.set(name, at(m.index));
  }
  for (const m of text.matchAll(/\bunsafe\s*\{/g)) unsafe.push(at(m.index));
  // An extern fn calls code the compiler cannot see, so it can do anything a native can.
  const ext = /\bextern\b/.exec(text);
  if (ext) natives.set('extern', at(ext.index));
  // Macro uses paste their arguments into the body, so a native's name can be written split
  // across the use (`sneak!(fs::, read_text, ...)`) and never appear in the source text.
  // Scan the expanded token stream as well: adjacent ident `::` ident tokens are a path.
  // String holes are expanded with the same table; every token keeps its source position.
  // Fail closed: if the source lexes (the parser already proved it does) these same
  // steps cannot throw, and if they ever do, that is a scan failure to surface, not a
  // clean result.
  {
    const table = new Map();
    const scanToks = (toks) => {
      const ex = expandMacros(toks, table);
      for (let k = 0; k < ex.length; k++) {
        const t = ex[k];
        if (t.kind === T.String && t.parts) {
          for (const part of t.parts) if (part.expr) scanToks(lex(part.expr, { line: part.line, col: part.col }));
          continue;
        }
        if (t.kind === T.Ident && ex[k + 1]?.kind === T.Op && ex[k + 1].value === '::' && ex[k + 2]?.kind === T.Ident) {
          const name = `${t.value}::${ex[k + 2].value}`;
          if ((CAPABILITY_OF[name] || RESERVED_NAMESPACES[t.value]) && !natives.has(name)) natives.set(name, { line: t.line, col: t.col });
        }
      }
    };
    scanToks(lex(src));
  }
  const caps = new Map();
  for (const name of natives.keys()) {
    const cap = name === 'extern' ? 'ffi' : (CAPABILITY_OF[name] ?? RESERVED_NAMESPACES[name.split('::')[0]]);
    if (!caps.has(cap)) caps.set(cap, []);
    caps.get(cap).push(name);
  }
  return { natives, unsafe, caps };
}

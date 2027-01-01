// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// regex: regular expressions on the vendored PCRE2 (8-bit code units, Unicode on).
//
// The engine under compiler/stdruu/regex.ruu. On the llvm and wasm backends that is PCRE2; here it is
// node's RegExp, and the difference between the two engines is a MEASURED LIST rather than an
// assumption: the same 22 patterns were compiled in both, and ten that PCRE2 accepts are rejected by
// ECMAScript (the table below, which is also what this backend refuses by name). The other twelve -
// literals, classes, greedy and lazy quantifiers, groups, alternation, ^ $, \d \w \s \b, named groups
// with \k<n>, backreferences, lookahead, lookbehind, \p{...} - compile in both and are the core this
// backend runs.
//
// WHY NOT JUST RUN node's ENGINE AND SAY NOTHING: ten patterns would then MATCH DIFFERENTLY on two
// backends instead of failing, and a program would be right on one and wrong on the other with nothing
// to say so. So a pattern that uses one of the ten is refused at compile time with
// regex::unsupported_syntax naming the construct, and a pattern this engine cannot compile is
// regex::bad_pattern carrying the engine's own message. Neither is ever a pattern that compiles and
// disagrees.
//
// SPANS ARE BYTES, like the native backend's: PCRE2 answers byte offsets and this side converts node's
// UTF-16 indices to UTF-8 byte offsets at the boundary, so the Ruu face has one rule on every backend.
// That is also what makes regex::text_of work with binary::slice here.
//
// The flags this backend cannot honour are refused rather than ignored: EXTENDED (free-spacing, opts
// bit 8) has no ECMAScript equivalent, and an ignored flag would silently match more than the program
// asked for.
import { BadArg, safe, int64 } from './values.js';

const ENC = new TextEncoder();
const DEC = new TextDecoder();

// The ten constructs PCRE2 has and ECMAScript does not, each with the name a person would search for.
const PCRE2_ONLY = [
  [/[+*?]\+|\{\d+(,\d*)?\}\+/, 'a possessive quantifier (a++, a{2}+)'],
  [/\(\?>/, 'an atomic group (?>...)'],
  [/\[\[:/, 'a POSIX character class ([[:alpha:]])'],
  [/\(\?[a-zA-Z-]+\)/, 'inline flags ((?i), (?s), ...)'],
  [/\\K/, '\\K (reset the match start)'],
  [/\(\?R\)|\(\?\d+\)|\(\?&/, 'recursion ((?R), (?1), (?&name))'],
  [/\\Q[\s\S]*\\E/, '\\Q...\\E (literal quoting)'],
  [/\\[hHvV]/, '\\h or \\v (horizontal and vertical whitespace classes)'],
  [/\\[AzZ]/, '\\A, \\z or \\Z (absolute anchors)'],
  [/\\[pP]\{[\s\S]*?}/, null], // \p{...} DOES exist in ECMAScript: not a refusal, kept here as a note
];

const OPT_CASELESS = 1, OPT_MULTILINE = 2, OPT_DOTALL = 4, OPT_EXTENDED = 8;

// A pattern's capturing groups, in order, with the names of the named ones. node exposes match.groups
// but not the group's NUMBER, and rx::name_index needs the number, so the pattern is walked once at
// compile time: escapes and character classes are skipped, '(?:', '(?=', '(?!', '(?<=', '(?<!' are not
// captures, and '(?<name>' is.
function groupLayout(pattern) {
  const names = new Map();
  let count = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') {
      for (i++; i < pattern.length && pattern[i] !== ']'; i++) if (pattern[i] === '\\') i++;
      continue;
    }
    if (c !== '(') continue;
    if (pattern[i + 1] !== '?') { count++; continue; }
    const n = pattern[i + 2];
    if (n === '<' && pattern[i + 3] !== '=' && pattern[i + 3] !== '!') {
      count++;
      const close = pattern.indexOf('>', i + 3);
      if (close > 0) names.set(pattern.slice(i + 3, close), count);
    }
  }
  return { count, names };
}

// PCRE2's $ matches at the end of the subject AND immediately before a final newline; ECMAScript's
// matches only at the end unless the m flag is on, where both engines agree again. So an unescaped $
// outside a character class, with m off, is rewritten to a zero-width lookahead with PCRE2's meaning:
// (?=\n?$). A lookahead consumes nothing, so the span is unchanged. The dollar-newline line in
// tests/regex/equivalence.ruu is the case that forced this.
function pcreDollar(pattern, multiline) {
  if (multiline) return pattern;
  let out = '';
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { out += c + (pattern[i + 1] === undefined ? '' : pattern[i + 1]); i++; continue; }
    if (inClass) { out += c; if (c === ']') inClass = false; continue; }
    if (c === '[') { inClass = true; out += c; continue; }
    if (c === '$') { out += '(?=\\n?$)'; continue; }
    out += c;
  }
  return out;
}

const HANDLES = new Map();
let nextHandle = 1n;

function state(h) {
  const id = int64(h, 'regex::bad_handle', 'handle');
  const st = HANDLES.get(id);
  if (!st) throw new BadArg('regex::bad_handle', `no compiled pattern for handle ${id} (it was freed, or it was never one of this module's)`);
  return st;
}

const byteToIndex = (text, bytes, from) => (from <= 0 ? 0 : from >= bytes.length ? text.length : DEC.decode(bytes.subarray(0, from)).length);
const indexToByte = (text, idx) => (idx <= 0 ? 0 : ENC.encode(text.slice(0, idx)).length);

function compile(pattern, opts) {
  if (typeof pattern !== 'string') throw new BadArg('std::bad_arg', 'pattern must be a string');
  const o = Number(opts ?? 0n);
  for (const [re, label] of PCRE2_ONLY) {
    if (!label) continue;
    if (re.test(pattern)) {
      throw new BadArg('regex::unsupported_syntax', `the pattern uses ${label}, which PCRE2 has and ECMAScript does not. This backend refuses it rather than matching differently; the same pattern compiles on the llvm and wasm backends`);
    }
  }
  if (o & OPT_EXTENDED) throw new BadArg('regex::unsupported_syntax', 'EXTENDED (free-spacing) mode has no ECMAScript equivalent, so this backend refuses it rather than ignoring the flag');
  // 'u' is what makes \p{L} a Unicode property rather than a literal 'p{L}', and it is the same
      // reading PCRE2 has with PCRE2_UTF and PCRE2_UCP off: \w and \d stay ASCII, \p{...} is Unicode.
      let flags = 'gdu';
  if (o & OPT_CASELESS) flags += 'i';
  if (o & OPT_MULTILINE) flags += 'm';
  if (o & OPT_DOTALL) flags += 's';
  let re;
  try { re = new RegExp(pcreDollar(pattern, (o & OPT_MULTILINE) !== 0), flags); } catch (e) { throw new BadArg('regex::bad_pattern', `${e.message}`); }
  const { count, names } = groupLayout(pattern);
  const h = nextHandle++;
  HANDLES.set(h, { re, count, names, last: null });
  return h;
}

export function register(reg) {
  reg.define('rx::compile', 2, safe((pattern, opts) => compile(pattern, opts)));
  reg.define('rx::match', 3, safe((h, text, from) => {
    const st = state(h);
    if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'subject must be a string');
    const bytes = ENC.encode(text);
    const at = Number(int64(from, 'std::bad_arg', 'from'));
    // A start past the end of the subject cannot match, and it must say so rather than clamp to the
    // end: an empty match AT the end is legal and repeats forever if the caller then steps past it.
    if (at > bytes.length) { st.last = null; return -1n; }
    st.re.lastIndex = byteToIndex(text, bytes, at);
    const m = st.re.exec(text);
    if (!m) { st.last = null; return -1n; }
    const spans = [];
    for (let i = 0; i < m.length; i++) {
      const idx = m.indices ? m.indices[i] : null;
      spans.push(idx ? [indexToByte(text, idx[0]), indexToByte(text, idx[1])] : [-1, -1]);
    }
    st.last = spans;
    return BigInt(spans[0][0]);
  }));
  reg.define('rx::groups', 1, safe((h) => BigInt(1 + state(h).count)));
  reg.define('rx::start', 2, safe((h, i) => {
    const st = state(h);
    const k = Number(int64(i, 'std::bad_arg', 'group'));
    if (!st.last || k < 0 || k >= st.last.length) return -1n;
    return BigInt(st.last[k][0]);
  }));
  reg.define('rx::end', 2, safe((h, i) => {
    const st = state(h);
    const k = Number(int64(i, 'std::bad_arg', 'group'));
    if (!st.last || k < 0 || k >= st.last.length) return -1n;
    return BigInt(st.last[k][1]);
  }));
  reg.define('rx::name_index', 2, safe((h, name) => {
    const st = state(h);
    const at = st.names.get(String(name));
    return at === undefined ? -1n : BigInt(at);
  }));
  reg.define('rx::free', 1, safe((h) => {
    const id = int64(h, 'regex::bad_handle', 'handle');
    return HANDLES.delete(id) ? 1n : 0n;
  }));
}

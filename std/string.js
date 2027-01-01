// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// string: text helpers that treat a string as a sequence of Unicode code points.
//
// Index rules, applied everywhere in this module: an index counts code points
// (not UTF-16 units and not bytes), a range is half-open [start, end), and a
// negative or out-of-range index is an Err, never a silent clamp.
//
// Limits worth knowing: case mapping is the Unicode default mapping (not the Turkic
// one), table-driven on every backend and verified identical on the interpreter, js,
// llvm and wasm by tests/stdruu/case_sweep.ruu, so "ß" -> "SS" can change the number
// of code points; a "grapheme cluster" (an emoji with a skin tone, a base letter plus
// a combining mark) still counts as several code points.

import { BadArg, safe, ok, index, int64, I64_MIN, I64_MAX } from './values.js';

const chars = (s) => Array.from(s);
const checkStr = (v, what = 'value') => {
  if (typeof v !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return v;
};
const isWs = (ch) => /\p{White_Space}/u.test(ch) || ch === '\uFEFF';
const MAX_TEXT = 1 << 20; // 1 Mi code points: a guard against accidental OOM

function sliceText(s, start, end) {
  const cs = chars(s);
  const lo = index(start, 'start');
  const hi = index(end, 'end');
  if (lo > hi) throw new BadArg('std::out_of_range', `start ${lo} is after end ${hi}`);
  if (hi > cs.length) throw new BadArg('std::out_of_range', `end ${hi} is past the end of the string (${cs.length})`);
  return cs.slice(lo, hi).join('');
}

export function register(reg) {
  reg.define('string::split', 2, safe((s, sep) => {
    checkStr(s, 'text'); checkStr(sep, 'separator');
    const parts = sep === '' ? chars(s) : s.split(sep);
    return { $vec: parts };
  }));
  reg.define('string::join', 2, safe((parts, sep) => {
    checkStr(sep, 'separator');
    const items = parts && parts.$vec ? parts.$vec : Array.isArray(parts) ? parts : null;
    if (!items) throw new BadArg('std::bad_arg', 'join needs a Vec<string>');
    for (const p of items) if (typeof p !== 'string') throw new BadArg('std::bad_arg', 'join needs a Vec<string>');
    return items.join(sep);
  }));
  reg.define('string::trim', 1, safe((s) => checkStr(s).trim()));
  // The same characters string::trim removes: Unicode White_Space plus U+FEFF, which is what the
  // native backends' std_is_ws accepts. Both sides use one predicate so the four backends agree.
  reg.define('string::split_whitespace', 1, safe((s) => {
    const cs = chars(checkStr(s, 'text'));
    const out = [];
    let cur = '';
    for (const ch of cs) {
      if (isWs(ch)) { if (cur !== '') { out.push(cur); cur = ''; } } else cur += ch;
    }
    if (cur !== '') out.push(cur);
    return { $vec: out };
  }));
  reg.define('string::insert', 3, safe((s, at, ins) => {
    const cs = chars(checkStr(s, 'text'));
    const k = index(at, 'index');
    if (k > cs.length) throw new BadArg('std::out_of_range', `index ${k} is past the end of the string (${cs.length})`);
    return ok(cs.slice(0, k).join('') + checkStr(ins, 'text') + cs.slice(k).join(''));
  }));
  reg.define('string::remove', 3, safe((s, at, count) => {
    const cs = chars(checkStr(s, 'text'));
    const k = index(at, 'index');
    const n = index(count, 'count');
    if (k > cs.length) throw new BadArg('std::out_of_range', `index ${k} is past the end of the string (${cs.length})`);
    if (n > cs.length - k) throw new BadArg('std::out_of_range', `removing ${n} from ${k} runs past the end of the string (${cs.length})`);
    return ok(cs.slice(0, k).join('') + cs.slice(k + n).join(''));
  }));
  reg.define('string::trim_matches', 2, safe((s, set) => {
    const cs = chars(checkStr(s, 'text'));
    const drop = new Set(chars(checkStr(set, 'characters')));
    let a = 0;
    let b = cs.length;
    while (a < b && drop.has(cs[a])) a += 1;
    while (b > a && drop.has(cs[b - 1])) b -= 1;
    return cs.slice(a, b).join('');
  }));
  reg.define('string::trim_start', 1, safe((s) => checkStr(s).trimStart()));
  reg.define('string::trim_end', 1, safe((s) => checkStr(s).trimEnd()));
  reg.define('string::replace', 3, safe((s, from, to) => {
    checkStr(s, 'text'); checkStr(from, 'pattern'); checkStr(to, 'replacement');
    if (from === '') throw new BadArg('std::bad_arg', 'replace needs a non-empty pattern');
    // A function replacement keeps `to` literal. String#replace would read $&,
    // $` and $$ in it as substitution patterns, which replace_all does not do.
    return s.replace(from, () => to);
  }));
  reg.define('string::replace_all', 3, safe((s, from, to) => {
    checkStr(s, 'text'); checkStr(from, 'pattern'); checkStr(to, 'replacement');
    if (from === '') throw new BadArg('std::bad_arg', 'replace_all needs a non-empty pattern');
    return s.split(from).join(to);
  }));
  // FNV-1a 64 over the UTF-8 bytes, seeded by the caller. Bytes, not codepoints: two strings that
  // share codepoints and differ in encoding must not share a key. The accumulator wraps on purpose,
  // so the value is a bit pattern, signed because the language has one 64-bit integer type.
  reg.define('string::hash', 2, safe((s, seed) => {
    checkStr(s, 'text');
    if (typeof seed !== 'bigint') throw new BadArg('std::bad_arg', 'seed must be an integer');
    const bytes = new TextEncoder().encode(s);
    let h = BigInt.asUintN(64, seed);
    for (let i = 0; i < bytes.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(bytes[i])) * 1099511628211n);
    return BigInt.asIntN(64, h);
  }));
  reg.define('string::find', 2, safe((s, needle) => {
    checkStr(s, 'text'); checkStr(needle, 'pattern');
    const at = s.indexOf(needle);
    if (at < 0) return null;
    return BigInt(chars(s.slice(0, at)).length);
  }));
  reg.define('string::rfind', 2, safe((s, needle) => {
    checkStr(s, 'text'); checkStr(needle, 'pattern');
    const at = s.lastIndexOf(needle);
    if (at < 0) return null;
    return BigInt(chars(s.slice(0, at)).length);
  }));
  reg.define('string::contains', 2, safe((s, needle) => {
    checkStr(s, 'text'); checkStr(needle, 'pattern');
    return s.includes(needle);
  }));
  reg.define('string::starts_with', 2, safe((s, prefix) => {
    checkStr(s, 'text'); checkStr(prefix, 'prefix');
    return s.startsWith(prefix);
  }));
  reg.define('string::ends_with', 2, safe((s, suffix) => {
    checkStr(s, 'text'); checkStr(suffix, 'suffix');
    return s.endsWith(suffix);
  }));
  reg.define('string::count', 2, safe((s, needle) => {
    checkStr(s, 'text'); checkStr(needle, 'pattern');
    if (needle === '') return BigInt(chars(s).length + 1);
    let n = 0n, from = 0;
    for (;;) {
      const at = s.indexOf(needle, from);
      if (at < 0) return n;
      n += 1n;
      from = at + needle.length;
    }
  }));
  reg.define('string::to_upper', 1, safe((s) => checkStr(s).toUpperCase()));
  reg.define('string::to_lower', 1, safe((s) => checkStr(s).toLowerCase()));
  reg.define('string::repeat', 2, safe((s, n) => {
    checkStr(s, 'text');
    const k = index(n, 'count');
    if (chars(s).length * k > MAX_TEXT) throw new BadArg('std::out_of_range', 'repeated text would be too large');
    return s.repeat(k);
  }));
  reg.define('string::slice', 3, safe((s, start, end) => ok(sliceText(checkStr(s), start, end))));
  reg.define('string::char_len', 1, safe((s) => BigInt(chars(checkStr(s)).length)));
  reg.define('string::byte_len', 1, safe((s) => BigInt(new TextEncoder().encode(checkStr(s)).length)));
  reg.define('string::chars', 1, safe((s) => ({ $vec: chars(checkStr(s)) })));
  reg.define('string::reverse', 1, safe((s) => chars(checkStr(s)).reverse().join('')));
  reg.define('string::is_empty', 1, safe((s) => checkStr(s).length === 0));
  // Character classes, by Unicode property. True when the string is not empty and every code
  // point has the property, so a one-character string from string::chars is the usual input.
  reg.define('string::is_alphabetic', 1, safe((s) => /^[\p{Alphabetic}]+$/u.test(checkStr(s))));
  // Input checks. Plain, ASCII-only rules; none of them reads a locale or a Unicode table.
  reg.define('string::is_ascii', 1, safe((s) => /^[\x00-\x7f]*$/.test(checkStr(s))));
  // The direction of a string, answered without decoding it into a bytes block: the four RTL ranges
  // bidi.ruu uses, walked over the string's own characters.
  reg.define('string::is_rtl', 1, safe((s) => { for (const ch of checkStr(s)) { const c = ch.codePointAt(0); if ((c >= 1424 && c <= 1983) || (c >= 1872 && c <= 1919) || (c >= 64336 && c <= 65023) || (c >= 65136 && c <= 65279)) return true; } return false; }));
  reg.define('string::is_valid_identifier', 1, safe((s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(checkStr(s))));
  reg.define('string::is_numeric_text', 1, safe((s) => /^[+-]?[0-9]+$/.test(checkStr(s))));
  reg.define('string::has_control_chars', 1, safe((s) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(checkStr(s))));
  reg.define('string::max_len_ok', 2, safe((s, n) => {
    checkStr(s, 'text');
    if (typeof n !== 'bigint') throw new BadArg('std::bad_arg', 'limit must be an integer');
    if (n < 0n) throw new BadArg('std::bad_arg', 'limit must not be negative');
    return BigInt(chars(s).length) <= n;
  }));
  reg.define('string::is_digit', 1, safe((s) => /^[\p{Nd}]+$/u.test(checkStr(s))));
  reg.define('string::is_alphanumeric', 1, safe((s) => /^[\p{Alphabetic}\p{Nd}]+$/u.test(checkStr(s))));
  reg.define('string::is_whitespace', 1, safe((s) => /^[\p{White_Space}]+$/u.test(checkStr(s))));
  reg.define('string::is_uppercase', 1, safe((s) => /^[\p{Uppercase}]+$/u.test(checkStr(s))));
  reg.define('string::is_lowercase', 1, safe((s) => /^[\p{Lowercase}]+$/u.test(checkStr(s))));
  reg.define('string::is_punctuation', 1, safe((s) => /^[\p{P}]+$/u.test(checkStr(s))));
  reg.define('string::pad_left', 3, safe((s, width, fill) => {
    checkStr(s, 'text');
    const w = index(width, 'width');
    checkStr(fill, 'fill');
    const f = chars(fill);
    if (f.length !== 1) throw new BadArg('std::bad_arg', 'fill must be exactly one code point');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const n = chars(s).length;
    if (n >= w) return s;
    return f[0].repeat(w - n) + s;
  }));
  reg.define('string::pad_right', 3, safe((s, width, fill) => {
    checkStr(s, 'text');
    const w = index(width, 'width');
    checkStr(fill, 'fill');
    const f = chars(fill);
    if (f.length !== 1) throw new BadArg('std::bad_arg', 'fill must be exactly one code point');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const n = chars(s).length;
    if (n >= w) return s;
    return s + f[0].repeat(w - n);
  }));
  reg.define('string::parse_int', 1, safe((s) => {
    checkStr(s, 'text');
    const t = s.trim();
    if (!/^[+-]?\d+$/.test(t)) throw new BadArg('std::bad_number', `"${s}" is not an integer`);
    const v = BigInt(t);
    if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', `"${s}" does not fit in int64`);
    return ok(v);
  }));
  reg.define('string::parse_float', 1, safe((s) => {
    checkStr(s, 'text');
    const t = s.trim();
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) throw new BadArg('std::bad_number', `"${s}" is not a decimal float`);
    const v = Number(t);
    if (!Number.isFinite(v)) throw new BadArg('std::range', `"${s}" is not finite`);
    return ok(v);
  }));
  reg.define('string::format_int', 2, safe((v, width) => {
    const x = int64(v);
    const w = index(width, 'width');
    if (w > MAX_TEXT) throw new BadArg('std::out_of_range', 'width is too large');
    const neg = x < 0n;
    const digits = (neg ? -x : x).toString();
    // Width is the whole field, sign included, like printf's %05d.
    const room = neg ? Math.max(w - 1, 0) : w;
    return (neg ? '-' : '') + digits.padStart(room, '0');
  }));
  reg.define('string::compare', 2, safe((a, b) => {
    checkStr(a, 'a'); checkStr(b, 'b');
    return a < b ? -1n : a > b ? 1n : 0n;
  }));
  reg.define('string::lines', 1, safe((s) => {
    checkStr(s, 'text');
    const body = s.endsWith('\n') ? s.slice(0, -1) : s;
    // A line ends at \n or \r\n; the \r of a CRLF is not part of the line. A lone \r stays.
    return { $vec: body === '' ? [] : body.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)) };
  }));
}

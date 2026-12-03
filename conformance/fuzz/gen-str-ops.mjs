#!/usr/bin/env node
// Generated conformance suite: string:: operations checked against an independent model written
// in plain JavaScript over code-point arrays (no Ruu code, no floats). The std docs define the
// semantics this model encodes: code-point indexing, half-open ranges, `lines` dropping the \r
// of a CRLF and not adding a trailing empty line, `split` keeping empty pieces, locale-
// independent Unicode case mapping (JS toUpperCase/toLowerCase).
//
//   node conformance/fuzz/gen-str-ops.mjs [out-dir]   (default fuzz-out-str)
//   node conformance/run.js <out-dir>/*.ruu
//
// Each fs<NN>.ruu prints one result per line; fs<NN>.exp is the model's expected stdout, which
// conformance/run.js compares byte for byte with the reference before any backend comparison.
// A model/Ruu disagreement is a real finding: report it, do not edit the model to match.
// Deterministic: same seed, same files, every time. All inputs stay in range, so no case traps.

import { writeFileSync, mkdirSync } from 'node:fs';
const OUT = process.argv[2] ?? 'fuzz-out-str';
mkdirSync(OUT, { recursive: true });

let seed = 777001;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const ri = (n) => Math.floor(rnd() * n);
const pick = (a) => a[ri(a.length)];

const ALPHABET = ['a', 'b', 'Z', 'é', 'ß', 'Σ', 'ο', '😀', '👍🏽', '́', ' ', ',', 'x', '0', '٤'];
function genText(maxLen = 12) {
  const n = ri(maxLen + 1);
  let s = '';
  for (let i = 0; i < n; i++) s += pick(ALPHABET);
  return s;
}
const cp = (s) => [...s];
const esc = (s) => [...s].map((c) => {
  const v = c.codePointAt(0);
  if (c === '\\') return '\\\\';
  if (c === '"') return '\\"';
  if (c === '\n') return '\\n';
  if (c === '\r') return '\\r';
  if (c === '\t') return '\\t';
  return v > 0x7e ? `\\u{${v.toString(16)}}` : c;
}).join('');

// model implementations (docs' semantics, code-point exact)
const M = {
  char_len: (s) => cp(s).length,
  byte_len: (s) => Buffer.byteLength(s, 'utf8'),
  reverse: (s) => cp(s).reverse().join(''),
  to_upper: (s) => s.toUpperCase(),
  to_lower: (s) => s.toLowerCase(),
  slice: (s, a, b) => cp(s).slice(a, b).join(''),
  split: (s, sep) => (sep === '' ? cp(s) : s.split(sep)),
  lines: (s) => {
    if (s === '') return [];
    const parts = s.replace(/\r\n/g, '\n').split('\n');
    if (s.replace(/\r\n/g, '\n').endsWith('\n')) parts.pop();
    return parts;
  },
  replace_all: (s, pat, rep) => s.split(pat).join(rep),
  count: (s, pat) => (pat === '' ? null : s.split(pat).length - 1),
  find: (s, pat) => { const i = s.indexOf(pat); return i < 0 ? null : cp(s.slice(0, i)).length; },
  trim: (s) => s.trim(),
  repeat: (s, n) => s.repeat(n),
  pad_left: (s, n, fill) => { const c = cp(s); return c.length >= n ? s : fill.repeat(n - c.length) + s; },
  is_ascii: (s) => [...s].every((c) => c.codePointAt(0) < 0x80),
  is_valid_identifier: (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s),
  is_numeric_text: (s) => /^[+-]?[0-9]+$/.test(s),
  has_control_chars: (s) => [...s].some((c) => { const v = c.codePointAt(0); return (v < 0x20 && v !== 9 && v !== 10 && v !== 13) || v === 0x7f; }),
  max_len_ok: (s, n) => cp(s).length <= n,
};
const show = (v) => (typeof v === 'boolean' ? (v ? 'true' : 'false') : Array.isArray(v) ? v.map((x) => `[${x}]`).join(' ') : String(v));

let total = 0;
for (let p = 0; p < 30; p++) {
  const lines = [], exp = [];
  while (lines.length < 12) {
    const s = genText();
    const S = `"${esc(s)}"`;
    const k = rnd();
    if (k < 0.08) { lines.push(`  print(to_string(string::char_len(${S})));`); exp.push(show(M.char_len(s))); }
    else if (k < 0.16) { lines.push(`  print(to_string(string::byte_len(${S})));`); exp.push(show(M.byte_len(s))); }
    else if (k < 0.24) { lines.push(`  print(string::reverse(${S}));`); exp.push(M.reverse(s)); }
    else if (k < 0.32) { lines.push(`  print(string::to_upper(${S}) + "|" + string::to_lower(${S}));`); exp.push(M.to_upper(s) + '|' + M.to_lower(s)); }
    else if (k < 0.4) { const c = cp(s); const a = ri(c.length + 1), b = a + ri(c.length - a + 1); lines.push(`  print(core::unwrap_or(string::slice(${S}, ${a}, ${b}), "ERR"));`); exp.push(M.slice(s, a, b)); }
    else if (k < 0.48) { const sep = pick(['a', ',', 'é', '😀', 'ab', ' ']); lines.push(`  print(to_string(string::split(${S}, "${esc(sep)}").len()));`); exp.push(show(M.split(s, sep).length)); }
    else if (k < 0.54) { lines.push(`  print(to_string(string::lines(${S}).len()));`); exp.push(show(M.lines(s).length)); }
    else if (k < 0.62) { const pat = pick(['a', 'é', '😀', 'ab', ',', 'x']); const rep = pick(['', 'Q', 'ß']); lines.push(`  print(string::replace_all(${S}, "${esc(pat)}", "${esc(rep)}"));`); exp.push(M.replace_all(s, pat, rep)); }
    else if (k < 0.68) { const pat = pick(['a', 'é', '😀', 'ab', ',']); lines.push(`  print(to_string(string::count(${S}, "${esc(pat)}")));`); exp.push(show(M.count(s, pat))); }
    else if (k < 0.74) { const pat = pick(['a', 'é', '😀', 'ab', ',', 'zzz']); lines.push(`  print(to_string(string::find(${S}, "${esc(pat)}") ?? 999));`); exp.push(show(M.find(s, pat) ?? 999)); }
    else if (k < 0.8) { lines.push(`  print(to_string(string::is_ascii(${S})) + to_string(string::is_valid_identifier(${S})) + to_string(string::is_numeric_text(${S})) + to_string(string::has_control_chars(${S})));`); exp.push(show(M.is_ascii(s)) + show(M.is_valid_identifier(s)) + show(M.is_numeric_text(s)) + show(M.has_control_chars(s))); }
    else if (k < 0.86) { const n = ri(8); lines.push(`  print(to_string(string::max_len_ok(${S}, ${n})));`); exp.push(show(M.max_len_ok(s, n))); }
    else if (k < 0.93) { const n = 1 + ri(4); lines.push(`  print(to_string(string::char_len(string::repeat(${S}, ${n}))));`); exp.push(show(M.char_len(M.repeat(s, n)))); }
    else { const n = ri(14); const fill = pick(['*', 'é', '😀']); lines.push(`  print(to_string(string::char_len(string::pad_left(${S}, ${n}, "${esc(fill)}"))));`); exp.push(show(M.char_len(M.pad_left(s, n, fill)))); }
    total++;
  }
  const n = String(p).padStart(2, '0');
  writeFileSync(`${OUT}/fs${n}.ruu`, `// generated: string:: ops vs an independent code-point model in plain JS\nfn main() {\n${lines.join('\n')}\n}\n`);
  writeFileSync(`${OUT}/fs${n}.exp`, exp.join('\n') + '\n');
}
console.log('string cases', total);

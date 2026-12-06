// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Generates compiler/backend/unicode_case.js from the Unicode Character Database, so the case
// tables have the same provenance as every other generated table in the tree: a committed
// generator over a named UCD version, not whatever the JavaScript engine happens to carry.
//
//   curl -O https://www.unicode.org/Public/17.0.0/ucd/UnicodeData.txt
//   curl -O https://www.unicode.org/Public/17.0.0/ucd/SpecialCasing.txt
//   curl -O https://www.unicode.org/Public/17.0.0/ucd/DerivedCoreProperties.txt
//   curl -O https://www.unicode.org/Public/17.0.0/ucd/PropList.txt
//   node compiler/backend/gen_unicode_case_ucd.mjs UnicodeData.txt SpecialCasing.txt \
//     DerivedCoreProperties.txt PropList.txt > compiler/backend/unicode_case.js
//
// The mappings are SpecialCasing.txt's unconditional entries first (the sharp s to SS, the
// ligature to FI, the dotted capital I to i plus a combining dot), then UnicodeData.txt's simple
// upper and lower fields, then the code point itself. U+03A3 is left out of the lower table
// because the runtime applies the Final_Sigma rule by context. The ranges are the derived
// properties the runtime needs: Cased, Case_Ignorable, Alphabetic, Uppercase, Lowercase, the Nd
// and P general categories, and White_Space.
//
// The generated text is byte-identical to what compiler/backend/gen_unicode_case.mjs produces by
// reading the same tables out of the JavaScript engine under Unicode 17.0, and
// tests/std_unicode_case.test.js keeps the two in agreement.
import { readFileSync } from 'node:fs';

const [ud, sc, dcp, pl] = process.argv.slice(2);
const hex = (h) => parseInt(h, 16);

const gc = new Map(), simpleUp = new Map(), simpleLow = new Map();
for (const line of readFileSync(ud, 'utf8').split('\n')) {
  const f = line.split(';');
  if (f.length < 15) continue;
  const cp = hex(f[0]); if (Number.isNaN(cp)) continue;
  gc.set(cp, f[2]);
  if (f[12].trim()) simpleUp.set(cp, hex(f[12].trim()));
  if (f[13].trim()) simpleLow.set(cp, hex(f[13].trim()));
}
const special = new Map();
for (const line of readFileSync(sc, 'utf8').split('\n')) {
  const body = line.split('#')[0].trim(); if (!body) continue;
  const f = body.split(';').map((x) => x.trim());
  if (f.length !== 5) continue;
  special.set(hex(f[0]), { lower: f[1].split(/\s+/).map(hex), upper: f[3].split(/\s+/).map(hex) });
}
function props(path, wanted) {
  const out = new Map(wanted.map((w) => [w, new Set()]));
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const body = line.split('#')[0].trim(); if (!body) continue;
    const f = body.split(';').map((x) => x.trim());
    if (f.length < 2 || !out.has(f[1])) continue;
    const [a, b] = f[0].split('..');
    const lo = hex(a), hi = b ? hex(b) : lo;
    for (let cp = lo; cp <= hi; cp++) out.get(f[1]).add(cp);
  }
  return out;
}
const P = props(dcp, ['Cased', 'Case_Ignorable', 'Alphabetic', 'Uppercase', 'Lowercase']);
const W = props(pl, ['White_Space']);
const alpha = P.get('Alphabetic'), nd = new Set([...gc].filter(([, g]) => g === 'Nd').map(([cp]) => cp));
const ws = W.get('White_Space'), upper = P.get('Uppercase'), lower = P.get('Lowercase');
const punct = new Set([...gc].filter(([, g]) => g.startsWith('P')).map(([cp]) => cp));
const cased = P.get('Cased'), ign = P.get('Case_Ignorable');

const cps = (s) => Array.from(s, (c) => c.codePointAt(0));
function mapFor(which, skip) {
  const rows = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    if (skip && skip(cp)) continue;
    const s = special.get(cp);
    let out;
    if (s && s[which] && !(s[which].length === 1 && s[which][0] === cp)) out = s[which];
    else if (which === 'upper' ? simpleUp.has(cp) : simpleLow.has(cp)) out = [which === 'upper' ? simpleUp.get(cp) : simpleLow.get(cp)];
    else out = [cp];
    if (out.length === 1 && out[0] === cp) continue;
    rows.push([cp, out]);
  }
  return rows;
}
const emitMap = (name, rows) => {
  const vals = [];
  const ks = rows.map((r) => r[0]);
  const offs = rows.map((r) => { const o = vals.length; vals.push(...r[1]); return (o << 2) | r[1].length; });
  return `static const uint32_t ${name}_K[] = {${ks.join(',')}};\n` +
    `static const uint32_t ${name}_O[] = {${offs.join(',')}};\n` +
    `static const uint32_t ${name}_V[] = {${vals.join(',')}};\n` +
    `#define ${name}_N ${rows.length}\n`;
};
function ranges(set) {
  const out = [];
  let start = -1;
  for (let cp = 0; cp <= 0x110000; cp++) {
    const on = cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && set.has(cp);
    if (on && start < 0) start = cp;
    if (!on && start >= 0) { out.push(start, cp - 1); start = -1; }
  }
  return out;
}
const emitRanges = (name, r) => `static const uint32_t ${name}_R[] = {${r.join(',')}};\n#define ${name}_N ${r.length / 2}\n`;

const body = emitMap('ruu_up', mapFor('upper')) + emitMap('ruu_low', mapFor('lower', (cp) => cp === 0x3a3)) +
  emitRanges('ruu_cased', ranges(cased)) + emitRanges('ruu_ign', ranges(ign)) +
  emitRanges('ruu_alpha', ranges(alpha)) + emitRanges('ruu_nd', ranges(nd)) + emitRanges('ruu_ws', ranges(ws)) +
  emitRanges('ruu_upper', ranges(upper)) + emitRanges('ruu_lower', ranges(lower)) + emitRanges('ruu_punct', ranges(punct));
const header = '// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.\n' +
  '// Generated by compiler/backend/gen_unicode_case_ucd.mjs. Do not edit by hand.\n' +
  '// UCD: Unicode 17.0.0 (UnicodeData.txt, SpecialCasing.txt, DerivedCoreProperties.txt, PropList.txt).\n' +
  'export const UNICODE_CASE_C = String.raw`\n';
process.stdout.write(header + body + '`;\n');

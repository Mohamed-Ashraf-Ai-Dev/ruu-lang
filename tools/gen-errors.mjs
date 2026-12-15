#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Regenerates the machine-generated section of docs/ERRORS.md from the compiler's own source:
// every diagnostic code it can report, the messages it reports them with, and the file each one
// is emitted from. The error reference is then a copy of what the compiler does, not a second
// list that can drift away from it.
//
//   node tools/gen-errors.mjs            rewrite the section between the two markers
//   node tools/gen-errors.mjs --check    exit 1 if the file is out of date (tests/errors_doc.test.js)
//
// Where the codes come from:
//   compiler/semantic/codes.js     the E0xxx registry and the bands (this file imports it)
//   compiler/**/*.js               the message each code is emitted with, and from where
//   compiler/interpreter + backend the runtime trap kinds (ruu_rt_trap, new Trap)
//
// Nothing here is hand-written: a message added to the compiler changes the next regeneration.

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, BANDS } from '../compiler/semantic/codes.js';
import { adviceFor } from './error-advice.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = join(ROOT, 'docs', 'ERRORS.md');
const BEGIN = '<!-- BEGIN GENERATED: node tools/gen-errors.mjs -->';
const END = '<!-- END GENERATED -->';

// Code literals: E0200, E-A120, E-D003, E-C001, E-BACKEND, E-MAIN, E-D000.
const CODE = /^E-(?:[A-Z]\d{3}|[A-Z]+)$|^E\d{4}$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    if (name === 'vendor' || name === 'node_modules') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.js') || name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

// String literals in a source file, in order, with the offset they start at. Comments are skipped:
// an apostrophe in a comment ("// don't") would otherwise open a string that swallows the rest of
// the file and desynchronises every literal after it.
function literals(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src[i] === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    const q = src[i];
    if (q !== "'" && q !== '"' && q !== '`') continue;
    const start = i;
    let j = i + 1, body = '';
    while (j < src.length) {
      const c = src[j];
      if (c === '\\') { body += src.slice(j, j + 2); j += 2; continue; }
      // A template's interpolation is copied whole, nested backticks and all: `...${list.map((n) =>
      // `'${n}'`)}` has a backtick inside the hole, and treating it as the end of the literal would
      // cut the message in half and put the fragment in the reference.
      if (q === '`' && c === '$' && src[j + 1] === '{') {
        const begin = j;
        let depth = 0;
        while (j < src.length) {
          const d = src[j];
          if (d === '{') depth++;
          else if (d === '}') { depth--; if (depth === 0) { j++; break; } }
          else if (d === "'" || d === '"' || d === '`') {
            const inner = d;
            j++;
            while (j < src.length && src[j] !== inner) { if (src[j] === '\\') j++; j++; }
          }
          j++;
        }
        body += src.slice(begin, j);
        continue;
      }
      if (c === q) break;
      body += c;
      j++;
    }
    if (j >= src.length) break;
    out.push({ at: start, body });
    i = j;
  }
  return out;
}

// A message shown in the doc: the literal text with its interpolations collapsed, so a template
// reads the way a reader sees it in a terminal.
// One interpolation, from `${` to its matching `}`, counting braces so a hole that builds a string
// inside itself (`${xs.map((n) => `'${n}'`).join(', ')}`) collapses as one thing instead of leaving
// its tail in the message.
function collapseHoles(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '$' && text[i + 1] === '{') {
      let depth = 0, j = i + 1;
      for (; j < text.length; j++) {
        const c = text[j];
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) break; }
        else if (c === "'" || c === '"' || c === '`') {
          const q = c;
          j++;
          while (j < text.length && text[j] !== q) { if (text[j] === '\\') j++; j++; }
        }
      }
      out += '...';
      i = j;
      continue;
    }
    out += text[i];
  }
  return out;
}

function messageText(body) {
  return collapseHoles(body)
    .replace(/(?:\.\.\.)+/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
}

const codes = new Map();   // code -> { files:Set, messages:Set }
const record = (code, file, msg) => {
  const e = codes.get(code) ?? { files: new Set(), messages: new Set() };
  e.files.add(relative(ROOT, file));
  if (msg) e.messages.add(msg);
  codes.set(code, e);
};

for (const file of [...walk(join(ROOT, 'compiler')), join(ROOT, 'bin', 'ruu.js')]) {
  // codes.js is the registry, not an emit site: it names a code and its one-line meaning.
  if (file === join(ROOT, 'compiler', 'semantic', 'codes.js')) continue;
  const src = readFileSync(file, 'utf8');
  const ls = literals(src);
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (!CODE.test(l.body)) continue;
    const code = l.body;
    // The message is the next literal that reads like prose, and only when nothing but a
    // separator sits between the code and it: `report('E0700', `msg`)`, `add('warning',
    // 'E-A120', `msg`, node)`, `code:'E0706',message:`msg``. A code followed by a variable
    // (`finding('error', 'E-A000', e.message, ...)`) has no literal message here.
    let msg = null;
    for (let k = i + 1; k < ls.length && k <= i + 3; k++) {
      if (ls[k].at - l.at > 400) break;
      const gap = src.slice(l.at + 1 + l.body.length + 1, ls[k].at);
      if (!/^(?:[\s,]*|[\s,]*message\s*:\s*)$/.test(gap)) break;
      const b = ls[k].body;
      if (CODE.test(b)) continue;
      if (!/[\s]/.test(b) && b.length < 12) continue;
      msg = messageText(b);
      break;
    }
    record(code, file, msg);
  }
}

// The runtime traps: the interpreter throws Trap(kind, message); the compiled runtime calls
// ruu_rt_trap(file, line, col, kind, message).
const traps = new Map();   // kind -> { files:Set, messages:Set }
const trap = (kind, file, msg) => {
  const e = traps.get(kind) ?? { files: new Set(), messages: new Set() };
  e.files.add(relative(ROOT, file));
  if (msg) e.messages.add(msg);
  traps.set(kind, e);
};
for (const file of walk(join(ROOT, 'compiler'))) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/new Trap\(\s*'([a-z_]+)'\s*,\s*[`'"]([\s\S]*?)[`'"]\s*[,)]/g)) {
    trap(m[1], file, messageText(m[2]));
  }
  for (const m of src.matchAll(/ruu_rt_trap\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*"([a-z_]+)"\s*,\s*"((?:\\.|[^"\\])*)"/g)) {
    trap(m[1], file, messageText(m[2]));
  }
}

const sorted = (set) => [...set].sort((a, b) => a.localeCompare(b));
// Every code has to carry advice: a code with no entry in tools/error-advice.mjs and no family
// default is a build failure here rather than a gap in the reference that nobody notices.
function advice(code) {
  const a = adviceFor(code);
  if (!a) throw new Error(`no advice for ${code}: add it to tools/error-advice.mjs`);
  return a;
}
const cell = (s) => String(s).replace(/\|/g, '\\|');
const codeIn = (m) => `\`${m}\``;

function render() {
  const out = [];
  const known = new Set(Object.keys(CODES));
  const extra = [...codes.keys()].filter((c) => !known.has(c)).sort();
  for (const band of BANDS) {
    const inBand = Object.keys(CODES).filter((c) => c >= band.from && c <= band.to).sort();
    if (!inBand.length) continue;
    out.push(`### ${band.from.slice(0, 3)}xx: ${band.title}`, '');
    for (const code of inBand) {
      const info = codes.get(code);
      const msgs = info ? sorted(info.messages) : [];
      out.push(`#### \`${code}\` ${CODES[code]}`, '');
      if (info) out.push(`Emitted from: ${sorted(info.files).map((f) => `\`${f}\``).join(', ')}`, '');
      if (msgs.length === 1) out.push(`Message: ${codeIn(msgs[0])}`, '');
      else if (msgs.length > 1) {
        out.push('Messages:', '');
        for (const m of msgs) out.push(`- ${codeIn(m)}`);
        out.push('');
      } else out.push('Message: (no literal message at the emit site)', '');
      out.push(`**What to do:** ${advice(code)}`, '');
    }
  }
  if (extra.length) {
    out.push('### Codes outside the E0xxx registry', '');
    for (const code of extra) {
      const info = codes.get(code);
      out.push(`#### \`${code}\``, '');
      out.push(`Emitted from: ${sorted(info.files).map((f) => `\`${f}\``).join(', ')}`, '');
      const msgs = sorted(info.messages);
      if (msgs.length) {
        out.push('Messages:', '');
        for (const m of msgs) out.push(`- ${codeIn(m)}`);
        out.push('');
      }
    }
  }
  out.push('### Runtime trap kinds', '');
  for (const kind of [...traps.keys()].sort()) {
    const info = traps.get(kind);
    out.push(`#### \`[${kind}]\``, '');
    out.push(`Raised from: ${sorted(info.files).map((f) => `\`${f}\``).join(', ')}`, '');
    const msgs = sorted(info.messages);
    if (msgs.length) {
      out.push('', 'Messages:', '');
      for (const m of msgs.slice(0, 40)) out.push(`- ${codeIn(m)}`);
      if (msgs.length > 40) out.push(`- ... and ${msgs.length - 40} more`, '');
      out.push('');
    } else out.push('');
  }
  return out.join('\n').trimEnd();
}

const generated = render();
const doc = readFileSync(DOC, 'utf8');
const a = doc.indexOf(BEGIN), b = doc.indexOf(END);
if (a < 0 || b < 0) {
  console.error(`docs/ERRORS.md has no generated section: it needs the markers ${BEGIN} and ${END}`);
  process.exit(2);
}
const next = `${doc.slice(0, a + BEGIN.length)}\n\n${generated}\n\n${doc.slice(b)}`;
if (process.argv.includes('--check')) {
  if (next !== doc) {
    console.error('docs/ERRORS.md is out of date: run node tools/gen-errors.mjs');
    process.exit(1);
  }
  console.log(`docs/ERRORS.md matches the compiler: ${codes.size} codes, ${traps.size} trap kinds`);
} else {
  writeFileSync(DOC, next);
  console.log(`wrote docs/ERRORS.md: ${codes.size} codes, ${traps.size} trap kinds`);
}

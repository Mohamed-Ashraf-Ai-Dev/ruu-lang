#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Writes the "every diagnostic" section of docs/SPEC.md from the same registry and the same advice
// data that docs/ERRORS.md uses, so the specification's list of refusals cannot drift from the
// compiler's codes:
//
//   node tools/gen-spec-errors.mjs            rewrite the section between the two markers
//   node tools/gen-spec-errors.mjs --check    exit 1 if the file is out of date
//
// The difference from docs/ERRORS.md is the question each page answers. ERRORS.md is the reference a
// person opens with a code in hand; this section is the specification's list of what the language
// refuses, in one table, so a reader can see the shape of the refusals without reading 1,000 lines.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, BANDS } from '../compiler/semantic/codes.js';
import { adviceFor } from './error-advice.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = join(ROOT, 'docs', 'SPEC.md');
const BEGIN = '<!-- BEGIN GENERATED: node tools/gen-spec-errors.mjs -->';
const END = '<!-- END GENERATED -->';

// The codes outside the E0xxx registry: the command line, capabilities, the audit, dependencies and
// the backends. They are taken from docs/ERRORS.md, which scans the sources, so this table cannot be
// missing a code the reference lists.
function outsideCodes() {
  let text = '';
  try { text = readFileSync(join(ROOT, 'docs', 'ERRORS.md'), 'utf8'); } catch { return []; }
  const found = new Set();
  for (const m of text.matchAll(/^#### `(E-[A-Za-z0-9]+)`/gm)) if (!CODES[m[1]]) found.add(m[1]);
  return [...found].sort();
}

const cell = (s) => String(s).replace(/\|/g, '\\|');

function render() {
  const out = [BEGIN, ''];
  out.push('| Code | What it refuses | What to do |', '| --- | --- | --- |');
  for (const band of BANDS) {
    const inBand = Object.keys(CODES).filter((c) => c >= band.from && c <= band.to).sort();
    for (const code of inBand) {
      const advice = adviceFor(code);
      if (!advice) throw new Error(`no advice for ${code}: add it to tools/error-advice.mjs`);
      out.push(`| \`${code}\` | ${cell(CODES[code])} | ${cell(advice)} |`);
    }
  }
  for (const code of outsideCodes()) {
    const advice = adviceFor(code);
    if (!advice) throw new Error(`no advice for ${code}: add it to tools/error-advice.mjs`);
    const meaning = CODES[code] ?? 'a code from the command line, the audit or the package layer';
    out.push(`| \`${code}\` | ${cell(meaning)} | ${cell(advice)} |`);
  }
  out.push('', END);
  return out.join('\n');
}

const doc = readFileSync(DOC, 'utf8');
const begin = doc.indexOf(BEGIN);
const end = doc.indexOf(END);
if (begin < 0 || end < 0) {
  console.error(`docs/SPEC.md has no generated section: it needs ${BEGIN} and ${END}`);
  process.exit(2);
}
const next = doc.slice(0, begin) + render() + doc.slice(end + END.length);

if (process.argv.includes('--check')) {
  if (next !== doc) {
    console.error('docs/SPEC.md is out of date: run node tools/gen-spec-errors.mjs');
    process.exit(1);
  }
  console.log('docs/SPEC.md matches the compiler and the advice data');
  process.exit(0);
}
writeFileSync(DOC, next);
console.log(`wrote docs/SPEC.md: ${Object.keys(CODES).length} codes in ${BANDS.length} bands`);

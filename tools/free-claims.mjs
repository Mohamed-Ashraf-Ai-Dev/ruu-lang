#!/usr/bin/env node
// The free claims in compiler/backend/llvm.js: enumerate them, or check that the map still covers
// every one.
//
// A comment that says a block is freed is a claim about ownership, and the expensive ones are the
// ones that do not say WHICH PATH they describe. The comment above core::ok was true of a let
// binding and was read as a statement about every path, and a Result in a loop leaked 1.00 block /
// 16.0 B a call until somebody asked. docs/FREE-CLAIMS.md carries a verdict for each line this
// script prints; this script is what makes the set reproducible and the map unable to rot quietly.
//
//   node tools/free-claims.mjs                    # print the count and every candidate line
//   node tools/free-claims.mjs --print-predicate  # print the one regex the set is built from
//   node tools/free-claims.mjs --check docs/FREE-CLAIMS.md
//                                                 # exit 1 if the map and the file disagree
//
// Exit 0 means the map covers exactly the lines the predicate finds on this tree. A line the map
// does not classify, or a classified line the predicate no longer finds, is a failure: the first is
// a claim nobody judged, the second is a verdict pointing at a sentence that has moved or gone.

import { readFileSync } from 'node:fs';

const SRC = 'compiler/backend/llvm.js';

// ONE predicate, in one place. It is deliberately about the assertion, not the word: a line that
// merely contains "free" (a function name, a free list, "freely") is not a claim.
const PREDICATE = /\b(?:is|are) freed\b|\bfrees (?:it|the|a|its|both|nothing)\b|\bthe free is\b|\breleases (?:it|the|a)\b|\bfreed (?:by|at|on|when|here|once|instead)\b/;

const VERDICTS = new Set(['SOUND', 'WRONG', 'UNKNOWN', 'NOT-A-CLAIM']);

function enumerate(path = SRC) {
  const lines = readFileSync(path, 'utf8').split('\n');
  const out = [];
  lines.forEach((l, i) => {
    const t = l.trim();
    if (t.startsWith('//') && PREDICATE.test(t)) out.push({ line: i + 1, text: t.replace(/^\/\/\s*/, '') });
  });
  return out;
}

const args = process.argv.slice(2);
if (args.includes('--print-predicate')) {
  console.log(PREDICATE.source);
  process.exit(0);
}

const rows = enumerate();

if (args[0] === '--check') {
  const docPath = args[1];
  if (!docPath) { console.error('usage: node tools/free-claims.mjs --check docs/FREE-CLAIMS.md'); process.exit(2); }
  const doc = readFileSync(docPath, 'utf8');
  const judged = new Map();
  for (const m of doc.matchAll(/^- \*\*L(\d+) ([A-Z-]+)\*\*/gm)) {
    if (!VERDICTS.has(m[2])) { console.error(`unknown verdict '${m[2]}' for L${m[1]}`); process.exit(1); }
    judged.set(+m[1], m[2]);
  }
  const found = new Set(rows.map((r) => r.line));
  const missing = rows.filter((r) => !judged.has(r.line));
  const stale = [...judged.keys()].filter((n) => !found.has(n)).sort((a, b) => a - b);
  if (missing.length || stale.length) {
    for (const r of missing) console.error(`UNJUDGED L${r.line}: ${r.text.slice(0, 110)}`);
    for (const n of stale) console.error(`STALE L${n}: the map classifies a line the predicate does not find`);
    console.error(`FAIL: ${rows.length} candidates, ${judged.size} judged, ${missing.length} unjudged, ${stale.length} stale`);
    process.exit(1);
  }
  const counts = {};
  for (const v of judged.values()) counts[v] = (counts[v] || 0) + 1;
  const summary = ['SOUND', 'WRONG', 'UNKNOWN', 'NOT-A-CLAIM'].map((v) => `${v} ${counts[v] || 0}`).join(', ');
  console.log(`OK: ${rows.length} candidates, every one judged (${summary})`);
  process.exit(0);
}

console.log(`count ${rows.length}`);
for (const r of rows) console.log(`${r.line}\t${r.text.slice(0, 130)}`);

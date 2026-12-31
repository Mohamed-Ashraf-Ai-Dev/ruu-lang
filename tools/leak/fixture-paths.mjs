#!/usr/bin/env node
// Every examples/leak path the leak table names, checked against the tree.
//
// The record this replaces was a grep. A row in tools/leak/shapes.mjs named a fixture that was
// never committed, and nothing compared the two, so the table described a file that did not exist.
// This script's own comments are stripped before it reads, so its prose cannot become a claim. A path in a row is a claim; the
// tree is the fact. This reads the claims out of the table and asks the tree.
//
//   node tools/leak/fixture-paths.mjs                 check against this tree
//   node tools/leak/fixture-paths.mjs --patches DIR   also say which patch in DIR adds a missing one
//
// Exit 0 when every named path is present or has a patch behind it, 1 when one is named with nothing
// behind it. The second case is the defect this exists for: a row that describes a file nobody wrote.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const table = join(root, 'tools/leak/shapes.mjs');

const args = process.argv.slice(2);
const patchDir = args.includes('--patches') ? args[args.indexOf('--patches') + 1] : null;

// The claims: every quoted path the table names, wherever it sits in a row.
const stripComments = (text) => text.split('\n').filter((l) => !/^\s*(\/\/|#|\*)/.test(l)).join('\n');
const src = stripComments(readFileSync(table, 'utf8'));
const named = [...src.matchAll(/'((?:examples|tests)\/[^']+\.ruu)'/g)].map((m) => m[1]);
const unique = [...new Set(named)].sort();

// What the patches behind us would add, when a directory of them is given.
const patched = new Map();
if (patchDir) {
  for (const f of readdirSync(patchDir).filter((n) => n.endsWith('.patch'))) {
    const text = readFileSync(join(patchDir, f), 'utf8');
    for (const m of text.matchAll(/^\+\+\+ b\/(.+)$/gm)) {
      if (!patched.has(m[1])) patched.set(m[1], f);
    }
  }
}

let missingNothing = 0, missingPatched = 0, present = 0;
for (const p of unique) {
  if (existsSync(join(root, p))) { present++; console.log(`PRESENT                    ${p}`); continue; }
  const patch = patched.get(p);
  if (patch) { missingPatched++; console.log(`ABSENT, PATCH BEHIND IT    ${p}  <- ${patch}`); continue; }
  missingNothing++;
  console.log(`ABSENT, NOTHING BEHIND IT  ${p}  <- the table names a file nobody wrote`);
}
console.log(`\n${unique.length} paths named in ${table.replace(root + '/', '')}: ${present} present, ${missingPatched} absent with a patch behind them, ${missingNothing} absent with nothing behind them`);
process.exit(missingNothing === 0 ? 0 : 1);

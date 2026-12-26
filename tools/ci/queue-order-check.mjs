// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A QUEUE ENTRY THAT IS NOT IN THE ORDER IS NOT A QUEUE POSITION, IT IS A NOTE. That sentence cost a
// day: canvas-units was routed, written into QUEUE.md, and then sat below the fold while 65 commits
// went past, because the list the lane executes from is the ORDER line and the entry was not on it.
//
// So the two lists are checked against each other. The LIVE part of the file is everything above the
// first "## History" heading - what a reader is meant to act on - and every entry named there (a bullet
// naming a branch ref or a .patch/.bundle file) must appear in an ORDER line. History is not checked:
// a landed branch is not an omission.
//
// Usage: node tools/ci/queue-order-check.mjs [--file /downloads/QUEUE.md]
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const at = args.indexOf('--file');
const file = at === -1 ? '/downloads/QUEUE.md' : args[at + 1];
let text;
try { text = readFileSync(file, 'utf8'); } catch (e) { console.error(`queue-order-check: cannot read ${file}: ${e.message}`); process.exit(2); }

const lines = text.split('\n');
const historyAt = lines.findIndex((l) => /^#{1,3}\s*History/i.test(l));
const live = historyAt === -1 ? lines : lines.slice(0, historyAt);
const order = lines.filter((l) => /^ORDER\b/.test(l)).join('\n');
// A branch ref has a slash (fix/..., feat/...), and a few entries are named without one (the canvas
// re-cut is canvas-units-recut). Both count: what matters is that the ORDER line names the thing the
// entry line names, not the shape of the name.
const REF = /\b(?:(?:fix|feat|leak|indep|libs|guard)\/[A-Za-z0-9._\/-]+[A-Za-z0-9]|canvas-units[A-Za-z0-9._-]*)/g;
const FILE = /\b[A-Za-z0-9._-]+\.(?:patch|bundle)\b/g;

// A landed or explicitly held item is not a queue position, so it is not an omission: the ORDER line
// is the list of things to do, and "landed" and "held by the parent, do not open" are answers.
const SETTLED = /\b(LANDED|HELD|refuted|SUPERSEDED|DO NOT)\b/i;
const SHA = /\b[0-9a-f]{12,40}\b/g;
const entries = [];
const settled = [];
for (const line of live) {
  if (!/^\s*-\s/.test(line)) continue;
  if (SETTLED.test(line)) { for (const r of new Set([...(line.match(REF) ?? []), ...(line.match(FILE) ?? [])])) settled.push(r); continue; }
  const refs = [...(line.match(REF) ?? []), ...(line.match(FILE) ?? [])];
  if (refs.length === 0) continue;
  const shas = line.match(SHA) ?? [];
  for (const r of new Set(refs)) entries.push({ token: r, shas, line: line.trim().slice(0, 110) });
}
if (entries.length === 0) {
  console.error(`queue-order-check: FAIL - no entries found in the live part of ${file}; the check cannot see the queue, which is not the same as the queue being empty`);
  process.exit(1);
}
if (!order) {
  console.error(`queue-order-check: FAIL - ${file} has no ORDER line, so nothing is in the order and ${entries.length} entries are notes`);
  process.exit(1);
}
const missing = entries.filter((e) => !order.includes(e.token) && !e.shas.some((sh) => order.includes(sh)));
for (const r of settled) console.log(`settled  ${r}`);
for (const e of entries) console.log(`${missing.includes(e) ? 'MISSING' : 'in order'}  ${e.token}`);
if (missing.length) {
  console.error(`queue-order-check: FAIL - ${missing.length} of ${entries.length} live entries are not in the ORDER line, so they are notes and not positions:`);
  for (const e of missing) console.error(`  ${e.token}  <- "${e.line}"`);
  process.exit(1);
}
console.log(`queue-order-check: OK - all ${entries.length} live entries appear in the ORDER line`);

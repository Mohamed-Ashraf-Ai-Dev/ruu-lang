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
const REF = /\b(?:(?:fix|feat|leak|indep|libs|guard)[-\/][A-Za-z0-9._\/-]+[A-Za-z0-9])/g;
const FILE = /\b[A-Za-z0-9._-]+\.(?:patch|bundle)\b/g;

// A landed or explicitly held item is not a queue position, so it is not an omission: the ORDER line
// is the list of things to do, and "landed" and "held by the parent, do not open" are answers.
const SETTLED = /\b(LANDED|HELD|refuted|SUPERSEDED|DO NOT)\b/i;
const SHA = /\b[0-9a-f]{12,40}\b/g;
const entries = [];
const settled = [];
const unexamined = [];
// THE OWED BLOCK IS PROSE, NOT POSITIONS. Items there have no branch yet - that is what "owed" means -
// so the no-ref rule does not apply to them; it applies to the LIVE ENTRIES list, which is where a
// queue position lives. The block ends at the next line that is neither blank nor a bullet.
let owed = false;
for (const line of live) {
  if (/^OWED\b/.test(line)) { owed = true; continue; }
  if (owed && line.trim() && !/^\s*-\s/.test(line)) owed = false;
  if (owed) continue;
  if (!/^\s*-\s/.test(line)) continue;
  if (SETTLED.test(line)) { for (const r of new Set([...(line.match(REF) ?? []), ...(line.match(FILE) ?? [])])) settled.push(r); continue; }
  const refs = [...(line.match(REF) ?? []), ...(line.match(FILE) ?? [])];
  // AN ENTRY WITH NO REF IS NOT CHECKED, AND PASSING OVER SOMETHING UNEXAMINED IS THE DEFECT THIS
  // FILE EXISTS TO CATCH. A live bullet that names no branch ref and no .patch/.bundle is a NOTE: the
  // check cannot tell whether the ORDER names it, so it says so out loud instead of skipping it. Not
  // hypothetical - an entry written as "tools/identity-check" was invisible to this check, and the
  // count went from 24 to 25 only when the branch was renamed fix/identity-check.
  if (refs.length === 0) { unexamined.push(line.trim().slice(0, 110)); continue; }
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
// THE SAME DISAGREEMENT FROM THE OTHER END: a ref the ORDER names that no live entry names is a ghost
// position - the entry was deleted or renamed and the ORDER still points at it, and the queue is read
// from the ORDER line, so a ghost is executed.
const liveTokens = new Set([...entries.map((e) => e.token), ...settled]);
const ghosts = [...new Set([...(order.match(REF) ?? []), ...(order.match(FILE) ?? [])])].filter((t) => !liveTokens.has(t));
// AND THE PART THE PATTERN CANNOT SEE: the ORDER line is split into its segments and EVERY segment
// must name a live entry - by ref, by file or by sha. A ghost whose name matches no pattern at all is
// invisible to the check above, and an ORDER that points at nothing is the same defect whether or not
// its name looks like a ref. Asking whether an entry carries the segment needs no vocabulary.
const allTokens = [...entries, ...settled.map((t) => ({ token: t, shas: [] }))];
// A parenthesis holds prose, and prose uses an arrow: "the route string -> binary::from_utf8 -> binary::get".
// Only a top-level arrow separates one ORDER position from the next, so the split tracks depth.
function splitTopLevel(text) {
  const out = [];
  let depth = 0, cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && text.startsWith('->', i)) { out.push(cur); cur = ''; i++; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
const orphans = splitTopLevel(order).map((seg) => seg.trim()).filter(Boolean)
  .filter((seg) => !allTokens.some((e) => seg.includes(e.token) || (e.shas ?? []).some((sh) => seg.includes(sh))));
for (const r of settled) console.log(`settled  ${r}`);
for (const e of entries) console.log(`${missing.includes(e) ? 'MISSING' : 'in order'}  ${e.token}`);
if (unexamined.length) {
  console.error(`queue-order-check: FAIL - ${unexamined.length} live entries name no branch ref and no .patch/.bundle, so this check could not examine them:`);
  for (const u of unexamined) console.error(`  "${u}"`);
  console.error('name the branch or the file the entry is about; an entry this check cannot examine is not a pass');
  process.exit(1);
}
if (ghosts.length) {
  console.error(`queue-order-check: FAIL - ${ghosts.length} refs in the ORDER line match no live entry, so the ORDER points at a ghost position:`);
  for (const g of ghosts) console.error(`  ${g}`);
  console.error('a deleted or renamed entry must leave the ORDER line with it');
  process.exit(1);
}
if (orphans.length) {
  console.error(`queue-order-check: FAIL - ${orphans.length} segments of the ORDER line name no live entry, so the ORDER points at something the queue does not carry:`);
  for (const o of orphans) console.error(`  "${o.slice(0, 120)}"`);
  console.error('every segment of the ORDER must name an entry, by ref, by file or by sha');
  process.exit(1);
}
if (missing.length) {
  console.error(`queue-order-check: FAIL - ${missing.length} of ${entries.length} live entries are not in the ORDER line, so they are notes and not positions:`);
  for (const e of missing) console.error(`  ${e.token}  <- "${e.line}"`);
  process.exit(1);
}
console.log(`queue-order-check: OK - all ${entries.length} live entries appear in the ORDER line`);

#!/usr/bin/env node
// Fails a lane that skipped a test for a reason nobody has allowed.
//
//   node tools/skip-gate.mjs <lane.tap> [<lane.tap> ...]
//
// A skip is a decision not to test, and a lane that quietly decides not to test still reports
// green. That is how "we forgot to install the toolchain" reads as proof. The rule here: a skip is
// only allowed when its exact reason appears in tests/skip-allowlist.txt, and that file carries one
// line per reason with the capability it stands for. Adding a new conditional skip therefore means
// editing the allowlist, deliberately, with the flag named - not slipping in a `skip:` that turns a
// whole lane into a no-op.
//
// Node's TAP reporter prints a skipped test as `ok 12 - name # SKIP reason`, at any indent, so the
// reason is read from there. A skip with no reason is itself an offender.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOW_FILE = join(ROOT, 'tests', 'skip-allowlist.txt');

function readAllow() {
  if (!existsSync(ALLOW_FILE)) {
    console.error(`skip-gate: ${ALLOW_FILE} is missing, so no skip can be allowed`);
    process.exit(2);
  }
  const allow = new Map();
  for (const raw of readFileSync(ALLOW_FILE, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [reason, note] = line.split('  #').map((s) => s.trim());
    if (!reason) continue;
    allow.set(reason, note ?? '');
  }
  return allow;
}

const lanes = process.argv.slice(2);
if (!lanes.length) {
  console.error('skip-gate: give it the TAP files to read, e.g. node tools/skip-gate.mjs /tmp/rest.tap');
  process.exit(2);
}

const allow = readAllow();
const offenders = new Map();
let total = 0;
let allowed = 0;

for (const lane of lanes) {
  if (!existsSync(lane)) {
    console.error(`skip-gate: ${lane} does not exist, so that lane cannot be audited`);
    process.exit(2);
  }
  const text = readFileSync(lane, 'utf8');
  for (const line of text.split('\n')) {
    const m = /^\s*ok \d+ - (.*?)(?: # SKIP(?: (.*))?)?\s*$/.exec(line);
    if (!m || m[2] === undefined) continue;
    total++;
    const reason = (m[2] ?? '').trim();
    if (reason && allow.has(reason)) { allowed++; continue; }
    const key = reason || '(skip with no reason given)';
    if (!offenders.has(key)) offenders.set(key, []);
    offenders.get(key).push(`${basename(lane)}: ${m[1].trim()}`);
  }
}

if (total) {
  console.log(`skip-gate: ${total} skip${total === 1 ? '' : 's'} across ${lanes.length} lane file(s), ${allowed} allowed`);
}
if (!offenders.size) {
  console.log('skip-gate: every skip is accounted for in tests/skip-allowlist.txt');
  process.exit(0);
}

console.error('skip-gate: these tests skipped for a reason tests/skip-allowlist.txt does not carry.');
console.error('A lane that skips is not a lane that passed: install the missing capability, or add');
console.error('the reason to the allowlist with the flag it stands for, in the same change.');
for (const [reason, where] of offenders) {
  console.error(`  - ${reason}`);
  for (const w of where.slice(0, 5)) console.error(`      ${w}`);
  if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
}
process.exit(1);

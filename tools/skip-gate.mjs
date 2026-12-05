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
// In CI a skip that names an unset environment variable is a failure, not a skip, and the allowlist
// cannot make it a skip. The workflow exports the variables the suite reads, so "set RUU_SHIMENV"
// means the export was lost, not that the capability is absent: seven font and widget suites skipped
// that way for a week while the run read as green. Locally the same skip is still just a skip, since
// a developer without the shim should get on with the rest of the suite.
//
// The one way out in CI is to say what is really missing: a reason naming something a hosted runner
// genuinely cannot have carries `# ci-exempt: <why>` in the allowlist, and the gate prints every
// exemption it uses, so an exemption stays visible instead of becoming furniture.
//
// Node's TAP reporter prints a skipped test as `ok 12 - name # SKIP reason`, at any indent, so the
// reason is read from there. A skip with no reason is itself an offender.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOW_FILE = join(ROOT, 'tests', 'skip-allowlist.txt');
const IN_CI = !!process.env.CI;

// A reason that says "set X", "needs X" or "X is not set" about an upper-case name is talking about
// an environment variable. That is the class CI cannot tolerate: the workflow is where those
// variables come from, so the fix is a workflow change and never a line in the allowlist.
function namesAnEnvironmentVariable(reason) {
  return /\b(?:set|export|needs?|missing|unset|not set)\b/i.test(reason) && /\b[A-Z][A-Z0-9_]{2,}\b/.test(reason);
}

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
    allow.set(reason, { note: note ?? '', ciExempt: /ci-exempt:/i.test(note ?? '') });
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
const envOffenders = new Map();
const exempted = new Set();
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
    // A test can be skipped for more than one missing thing at once, and a chain of `||` in a skip
    // condition reports only the first it reaches - which hides the others, and a hidden reason is
    // how a skip stops being true (the sqlite cross-target test reported "run build.sh first" on a
    // runner that also had no Android SDK). So a reason may be several parts separated by "; ",
    // each judged on its own: the skip is allowed only when every part is allowed, and every part
    // that is not gets printed under its own heading.
    const parts = reason ? reason.split('; ').map((s) => s.trim()).filter(Boolean) : [];
    if (!parts.length) {
      const key = '(skip with no reason given)';
      if (!offenders.has(key)) offenders.set(key, []);
      offenders.get(key).push(`${basename(lane)}: ${m[1].trim()}`);
      continue;
    }
    let clean = true;
    for (const part of parts) {
      const entry = allow.get(part);
      if (IN_CI && namesAnEnvironmentVariable(part) && !(entry && entry.ciExempt)) {
        if (!envOffenders.has(part)) envOffenders.set(part, []);
        envOffenders.get(part).push(`${basename(lane)}: ${m[1].trim()}`);
        clean = false;
        continue;
      }
      if (entry) {
        if (entry.ciExempt) exempted.add(part);
        continue;
      }
      if (!offenders.has(part)) offenders.set(part, []);
      offenders.get(part).push(`${basename(lane)}: ${m[1].trim()}`);
      clean = false;
    }
    if (clean) allowed++;
  }
}

if (total) {
  console.log(`skip-gate: ${total} skip${total === 1 ? '' : 's'} across ${lanes.length} lane file(s), ${allowed} allowed`);
}
if (exempted.size) {
  console.log(`skip-gate: ${exempted.size} reason(s) exempt in CI by tests/skip-allowlist.txt: ${[...exempted].map((r) => `"${r}"`).join(', ')}`);
}
if (envOffenders.size) {
  console.error('skip-gate: in CI a skip that names an unset environment variable is a failure, not a skip.');
  console.error('The workflow exports the variables the suite reads, so a skip like this means the');
  console.error('export was lost, or this lane is running without the capability it is meant to have.');
  console.error('Fix the workflow. This reason cannot be allowed in tests/skip-allowlist.txt; if what is');
  console.error('really missing is something a hosted runner cannot have, say that instead, and mark the');
  console.error('line `# ci-exempt: <why>` so the exemption is printed on every run that uses it.');
  for (const [reason, where] of envOffenders) {
    console.error(`  - ${reason}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
    if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
  }
}
if (offenders.size) {
  console.error('skip-gate: these tests skipped for a reason tests/skip-allowlist.txt does not carry.');
  console.error('A lane that skips is not a lane that passed: install the missing capability, or add');
  console.error('the reason to the allowlist with the flag it stands for, in the same change.');
  for (const [reason, where] of offenders) {
    console.error(`  - ${reason}`);
    for (const w of where.slice(0, 5)) console.error(`      ${w}`);
    if (where.length > 5) console.error(`      ... and ${where.length - 5} more`);
  }
}
if (!offenders.size && !envOffenders.size) {
  console.log('skip-gate: every skip is accounted for in tests/skip-allowlist.txt');
  process.exit(0);
}
process.exit(1);

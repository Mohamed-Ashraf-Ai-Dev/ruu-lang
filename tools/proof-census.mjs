// WHICH OF THE PROOFS EVER MISS, MEASURED RATHER THAN ARGUED.
//
// Every proof in the llvm emitter that looks up a declaration or a signature used to answer the same
// false whether it had read its subject and refused or had never found it. Each one now records the
// absence under its own reason and returns null, which changes no ownership decision - null and
// false are both "do not free" - and buys a census: the summary-deny line says, per program, how
// often each proof declined because it had nothing to read.
//
// THIS TOOL REFUSES TO BE TRUSTED UNTIL IT PROVES IT CAN SEE A MISS. A census that reports zero for
// everything looks exactly like a census that is reading nothing - the defect of the whole evening,
// and one this lane produced itself earlier by grepping a log the harness never wrote to. So the
// first program given to it must be one that is known to miss, and if it does not fire the tool
// exits 2 and the numbers it printed mean nothing.
//
// Usage: node tools/proof-census.mjs --expect-fire <known-miss.ruu> [more.ruu ...]
// Exit: 0 measured, 1 a program produced no line (a void measurement), 2 the capture did not fire.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const COLS = ['noBody', 'ambiguous', 'fieldCallable', 'retains', 'noDecl', 'noSig'];

function censusOne(file) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-census-'));
  try {
    const r = spawnSync(process.execPath, [cli, 'build', '--backend=llvm', `--out=${join(dir, 'o')}`, file], {
      encoding: 'utf8',
      env: { ...process.env, RUU_DBG_SUMMARY: '1', RUU_DBG_SUMMARY_SUBJECTS: '1' },
    });
    const out = r.stdout + r.stderr;
    const subjects = [...out.matchAll(/^summary-subject (\S+) (.+)$/gm)].map((x) => `${x[1]} ${x[2]}`);
    const m = /summary-deny ([^\n]*)/.exec(out);
    if (!m) return { file, line: null, counts: null, subjects, failed: r.status !== 0 };
    const counts = {};
    for (const c of COLS) {
      const mm = new RegExp(`${c}=(\\d+)`).exec(m[1]);
      counts[c] = mm ? Number(mm[1]) : 0;
    }
    return { file, line: `summary-deny ${m[1]}`, counts, subjects, failed: r.status !== 0 };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const args = process.argv.slice(2);
const fireAt = args.indexOf('--expect-fire');
const knownMiss = fireAt >= 0 ? args[fireAt + 1] : null;
const files = args.filter((a, i) => a !== '--expect-fire' && i !== fireAt + 1);

if (!files.length && !knownMiss) {
  console.error('proof-census: give it programs to measure, and --expect-fire one that is known to miss');
  process.exit(1);
}

// 1. THE CAPTURE MUST FIRE BEFORE ANY ZERO MEANS ANYTHING.
if (knownMiss) {
  const k = censusOne(knownMiss);
  const fired = k.counts && (k.counts.noDecl + k.counts.noSig) > 0;
  console.log(`${k.failed ? 'FAILED ' : ''}${basename(k.file)}  ${k.line ?? 'NO LINE'}`);
  if (!fired) {
    console.error('proof-census: THE CAPTURE DID NOT FIRE on the known-miss program - this census is not reading the emitter, so a zero from it would mean nothing. Refusing to report the corpus.');
    process.exit(2);
  }
}

// 2. THE CORPUS.
const rows = [];
let void_ = 0;
for (const f of files) {
  if (knownMiss && f === knownMiss) continue;
  const r = censusOne(f);
  if (!r.line) { void_ += 1; console.log(`${basename(f)}  NO SUMMARY LINE${r.failed ? ' (the build failed)' : ''}`); continue; }
  rows.push(r);
  console.log(`${basename(f)}  ${r.line}`);
}
// 3. WHO the declines were about. A count says how often a proof declined; the name says whether
// the emitter had no information about a std native (a correct absence a table could cover) or
// failed to resolve a user function (a bug). Printed as a table because the second list is the one
// that names a defect.
const perName = new Map();
for (const r of rows) for (const sub of r.subjects ?? []) perName.set(sub, (perName.get(sub) ?? 0) + 1);
if (perName.size) {
  const sorted = [...perName.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`SUBJECTS: ${sorted.length} distinct, ${sorted.reduce((a, [, n]) => a + n, 0)} decline(s)`);
  for (const [k, n] of sorted) console.log(`  ${n}\t${k}`);
}
const totals = {};
for (const c of COLS) totals[c] = rows.reduce((a, r) => a + r.counts[c], 0);
console.log(`TOTAL over ${rows.length} program(s): ${COLS.map((c) => `${c}=${totals[c]}`).join(' ')}`);
if (void_) {
  console.error(`proof-census: ${void_} program(s) produced no summary line, so the total above is over a SUBSET. Fix the capture before quoting it.`);
  process.exit(1);
}

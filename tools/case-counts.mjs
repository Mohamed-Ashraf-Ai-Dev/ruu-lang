#!/usr/bin/env node
// A count that cannot tell "passed" from "did not run" is not a verdict.
//
// The invariant this enforces: every file a lane was handed either reports the number of cases it
// reported last time, or the run fails naming the file and both numbers. A file that declares ten
// cases and registers three used to read as "3 tests, 3 pass", and a file that registers none reads
// as "1 tests, 0 fail" because node names the FILE as the single top-level entry. Both are green
// runs over work that did not happen.
//
//   node tools/case-counts.mjs --record <lane.log> --files <list> [--table <json>]
//   node tools/case-counts.mjs --check  <lane.log> --files <list> [--table <json>]
//   node tools/case-counts.mjs --record --records <dir>      seed from the lane artifacts
//   node tools/case-counts.mjs --check  --records <dir>      check against them
//
// The --records form is the one CI uses: tools/test-lanes.mjs --counts writes `per_file` into each
// lane's record, the union job already downloads all four, and the table is seeded from the same run
// the gate is about to check rather than from a local run assembled by hand.
//
// Two rules, and they catch different things:
//
//   1. THE NAME RULE, which needs no table. A top-level entry whose name is exactly a file in the
//      list means that file contributed no cases: node prints the path as the entry when a file
//      registers nothing. A count cannot see this, because the count is 1 either way.
//   2. THE TABLE RULE, which is what catches a partial loss. Each file's reported count is compared
//      with the count recorded the last time it was deliberately recorded, and a DECREASE fails.
//      A file that is not in the table fails too: a new file has to be recorded on purpose, the same
//      discipline the lane-weights table needs to stop going stale, and the same reason.
//
// Why not count `test(` call sites in the source: it cannot be right. tests/fixtures/case_counts/
// three_of_ten.test.js declares ten cases from two call sites inside loops, and a file with a
// parameterised helper has one call site and fifty cases. The call-site count is a different number
// from the declared count in both directions, so a gate built on it would be red for the wrong
// reason on a healthy tree. That is measured in tests/case_counts.test.js rather than argued here.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TABLE = process.env.RUU_CASE_TABLE ? resolve(process.env.RUU_CASE_TABLE) : join(ROOT, 'tools', 'test-file-cases.json');

function flag(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

// One line per file, printed by tests/run-tests.mjs: `RUU-RUN: ok <file> - N tests, 0 fail, Ss`.
function perFile(logText) {
  const counts = new Map();
  const failed = new Map();
  for (const line of logText.split('\n')) {
    const ok = line.match(/RUU-RUN: ok (\S+) - (\d+) tests?,/);
    if (ok) counts.set(ok[1], Number(ok[2]));
    const bad = line.match(/RUU-RUN: (?:INCOMPLETE|TIMEOUT|LEFTOVER) (\S+) - /);
    if (bad) failed.set(bad[1], line.trim());
  }
  return { counts, failed };
}

// Top-level TAP entries, whatever their indent: `ok 1 - name` / `not ok 3 - name`.
function entryNames(logText) {
  const names = new Set();
  for (const line of logText.split('\n')) {
    const m = line.match(/^(?:not )?ok \d+ - (.+?)(?: # (?:SKIP|TODO).*)?$/);
    if (m) names.add(m[1].trim());
  }
  return names;
}

function readTable(path) {
  if (!existsSync(path)) return { files: {} };
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    console.log(`case-counts: the table at ${path} is not readable JSON (${e.message}), so no count in it can be trusted`);
    process.exit(2);
  }
}

// The lane artifacts: one JSON per lane, each carrying `files` and `per_file`.
function fromRecords(dir) {
  const counts = new Map();
  const failed = new Map();
  const files = [];
  if (!existsSync(dir)) {
    console.log(`case-counts: no records directory at ${dir}, so these counts cannot say what ran`);
    process.exit(2);
  }
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    const p = join(dir, entry);
    let rec;
    try {
      rec = JSON.parse(readFileSync(p, 'utf8'));
    } catch (e) {
      console.log(`case-counts: ${p} is not readable JSON (${e.message}), so no count in it can be trusted`);
      process.exit(2);
    }
    for (const f of rec.files || []) files.push(f);
    for (const [f, n] of Object.entries(rec.per_file || {})) counts.set(f, Number(n));
    if (rec.complete === false) failed.set(`lane-${rec.lane}`, `lane ${rec.lane} recorded complete=false${rec.why ? `: ${rec.why}` : ''}`);
  }
  if (!counts.size && files.length) {
    console.log('case-counts: the records carry a file list but no per_file counts, so nothing here says how many cases any file registered. That is a record written before tools/test-lanes.mjs --counts emitted per_file; re-record it rather than treating the absence as zero.');
    process.exit(2);
  }
  return { counts, failed, files };
}

function main() {
  const mode = process.argv.includes('--record') ? 'record' : process.argv.includes('--check') ? 'check' : null;
  const recordsDir = flag('records');
  const logPath = flag('record') ?? flag('check');
  const filesPath = flag('files');
  const tablePath = flag('table', TABLE);
  if (recordsDir && recordsDir !== true) {
    const r = fromRecords(recordsDir);
    return run(mode, { counts: r.counts, failed: new Map(), files: [...new Set(r.files)] }, tablePath, recordsDir);
  }
  if (!mode || !logPath || logPath === true) {
    console.log('case-counts: --record <lane.log> or --check <lane.log>, with --files <list>');
    process.exit(2);
  }
  if (!filesPath || filesPath === true || !existsSync(filesPath)) {
    console.log(`case-counts: --files needs the list of files this lane was handed (${filesPath})`);
    process.exit(2);
  }
  if (!existsSync(logPath)) {
    console.log(`case-counts: no log at ${logPath}, so these counts cannot say what ran`);
    process.exit(2);
  }
  const files = readFileSync(filesPath, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const logText = readFileSync(logPath, 'utf8');
  const { counts, failed } = perFile(logText);
  const names = entryNames(logText);
  return run(mode, { counts, failed, files, names }, tablePath, logPath);
}

function run(mode, { counts, failed, files, names }, tablePath, source) {
  const table = readTable(tablePath);

  if (mode === 'record') {
    const next = { ...(table.files || {}) };
    let recorded = 0;
    for (const f of files) {
      if (!counts.has(f)) continue;
      next[f] = counts.get(f);
      recorded++;
    }
    const out = {
      _source: {
        why: 'per-file case counts, recorded from a lane log by tools/case-counts.mjs --record; a DECREASE against this file fails the gate, and a file that is not here fails until it is recorded on purpose',
        log: source,
        files_asked: files.length,
        files_recorded: recorded,
      },
      files: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))),
    };
    writeFileSync(tablePath, `${JSON.stringify(out, null, 1)}\n`);
    console.log(`case-counts: recorded ${recorded} of ${files.length} file(s) into ${tablePath}`);
    process.exit(0);
  }

  const errors = [];
  const notes = [];
  for (const f of files) {
    if (failed.has(f)) {
      errors.push(`${f} did not complete: ${failed.get(f)}`);
      continue;
    }
    if (!counts.has(f)) {
      errors.push(`${f} was handed to the runner and printed no per-file line, so nothing in this run says how many of its cases ran`);
      continue;
    }
    if (names && names.has(f)) {
      errors.push(`${f} registered NO cases: node named the file itself as the single top-level entry, which is what it prints when a file contributes none. A count cannot see this - it reads as one passing test`);
      continue;
    }
    const want = (table.files || {})[f];
    const got = counts.get(f);
    if (typeof want !== 'number') {
      errors.push(`${f} is not in ${tablePath}, so there is no count to hold it to. Record it on purpose with --record rather than letting a new file pass unwatched`);
      continue;
    }
    if (got < want) {
      errors.push(`${f} registered ${got} case(s) where ${want} were recorded: ${want - got} case(s) are not running. That is a file that lost cases, not a file that changed`);
    } else if (got > want) {
      notes.push(`${f} registered ${got} case(s) where ${want} were recorded; re-record to raise the bar`);
    }
  }
  for (const n of notes) console.log(`case-counts: note: ${n}`);
  if (errors.length) {
    for (const e of errors) console.log(`case-counts: ${e}`);
    console.log(`case-counts: ${errors.length} file(s) whose cases are not accounted for`);
    process.exit(1);
  }
  console.log(`case-counts: every one of ${files.length} file(s) registered the cases it was recorded with`);
  process.exit(0);
}

main();

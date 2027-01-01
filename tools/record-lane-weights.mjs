#!/usr/bin/env node
// RECORD A WEIGHT FROM A RUN THAT DID THE WORK, OR REFUSE.
//
// tools/test-lane-weights.json decides a suite-walk lane's cap per file, and 483 of its 484 numbers
// came from ONE run (48270267218, 9 Dec) with no per-file evidence kept. tests/std_llvm.test.js
// carries 12.6 s there against a 280 s measurement on the same runner class, and the file skips its
// cases when zig is missing - so a number in that table can be a file that did no work, and nothing in
// the table could have said so.
//
// This reads the per-file artifact the walk now writes (tools/suite-walk.mjs, `${log}.json`) and
// records only what a run actually measured: verdict COMPLETE, skipped 0. Everything else is refused
// with the reason, and a refusal exits 2 so a partial table cannot be written by accident.
//
//   node tools/record-lane-weights.mjs --from suite-walk.log.json --run 50212279173 --job 154855816418
//   node tools/record-lane-weights.mjs --from a.json --from b.json --run R --job J --write
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const many = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const one = (name) => many(name)[0];
const has = (name) => argv.includes(`--${name}`);

const froms = many('from');
if (!froms.length) {
  console.error('record-lane-weights: --from <artifact.json> is required (the walk writes it beside its log)');
  process.exit(2);
}
const runId = one('run');
const jobId = one('job');
if (!runId) {
  console.error('record-lane-weights: --run <id> is required. A weight with no run behind it is a number nobody can check, which is how the last 484 were recorded.');
  process.exit(2);
}

const usable = [];
const refused = [];
// THE TABLE AS IT STANDS, read before anything is written: the line below compares what the walk
// SAW with what the table HOLDS, and that pair is the sentence this row is missing - a table of 484
// weights against a pool of 657 files is a fact about coverage, and nothing printed it.
const tablePath = join(root, 'tools', 'test-lane-weights.json');
const tableBefore = JSON.parse(readFileSync(tablePath, 'utf8'));
const seenFiles = new Set();
for (const f of froms) {
  let art;
  try {
    art = JSON.parse(readFileSync(f, 'utf8'));
  } catch (e) {
    console.error(`record-lane-weights: cannot read ${f}: ${e.message}`);
    process.exit(2);
  }
  for (const r of art.files ?? []) {
    if (r && r.file) seenFiles.add(r.file);
    // THE REFUSAL. A file killed at its cap produced no verdict, and a file that skipped its cases did
    // not do the work; neither is a measurement of anything.
    if (!r.complete) { refused.push({ ...r, why: `verdict is not COMPLETE (${String(r.verdict).slice(0, 90)})` }); continue; }
    if (Number(r.skipped) > 0) { refused.push({ ...r, why: `skipped ${r.skipped} case(s), so the seconds are for the cases that ran` }); continue; }
    if (!(Number(r.secs) > 0)) { refused.push({ ...r, why: `seconds is ${r.secs}` }); continue; }
    usable.push(r);
  }
}

// PER FILE, NOT PER TABLE. A file that legitimately skips on one runner - a browser test with no
// Chrome, a case gated on a tool that lane does not install - must not block the re-derivation of the
// other 483, or the recorder becomes a thing nobody can satisfy. So the usable files are written, the
// refused files KEEP their old weight, and both lists are printed: a table with 470 fresh weights and
// 14 declared-stale ones is better than no table, as long as the 14 are named.
for (const r of refused) console.log(`NOT RE-DERIVED ${r.file}: ${r.why} - its old weight is kept`);
console.log(`\n${usable.length} file(s) re-derived, ${refused.length} not re-derived (old weight kept), from ${froms.length} artifact(s), run ${runId}${jobId ? ` job ${jobId}` : ''}`);
for (const r of usable) console.log(`  RE-DERIVED ${r.file} ${r.secs}s`);
const tableFiles = Object.keys(tableBefore.seconds ?? {});
const weighted = new Set(tableFiles);
const seenNoWeight = [...seenFiles].filter((f) => !weighted.has(f));
const weightNotSeen = tableFiles.filter((f) => !seenFiles.has(f));
console.log(`files seen in the artifact(s): ${seenFiles.size}; the weight table holds ${weighted.size}; `
  + `${seenNoWeight.length} seen file(s) have no weight and ${weightNotSeen.length} weighted file(s) were not in this run`);

if (has('write') && usable.length) {
  const p = join(root, 'tools', 'test-lane-weights.json');
  const table = JSON.parse(readFileSync(p, 'utf8'));
  table.seconds = table.seconds ?? {};
  table.measured = table.measured ?? {};
  table.measured.overrides = table.measured.overrides ?? {};
  const at = new Date().toISOString();
  for (const r of usable) {
    const previous = table.seconds[r.file];
    table.seconds[r.file] = Number(r.secs);
    table.measured.overrides[r.file] = {
      seconds: Number(r.secs),
      run_id: Number(runId),
      ...(jobId ? { job_id: Number(jobId) } : {}),
      why: `re-measured ${at} from the walk's per-file artifact: the file COMPLETED with skipped=0 in ${r.secs}s, replacing ${previous ?? 'no recorded weight'}.`,
    };
  }
  writeFileSync(p, JSON.stringify(table, null, 1) + '\n');
  console.log(`\nwrote ${usable.length} weight(s) into tools/test-lane-weights.json; ${refused.length} kept their old value`);
}

// A run that re-derived NOTHING is a failure: either the artifact is wrong or the whole lane skipped,
// and in both cases a table written from it would be a table of guesses.
process.exit(usable.length ? 0 : 2);

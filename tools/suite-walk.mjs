#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Walk every file in a list, one `tests/run-tests.mjs` invocation per file, and append exactly one
// line per file to a log:
//
//   FILE <path> <secs>s rc=<rc> RUU-RUN: COMPLETE|INCOMPLETE|NOT JUDGED|NO SUMMARY [skipped=N reason="..."]
//
// Why one file per invocation. A batch shares one timeout across files, so a heavy neighbour can
// kill a light one and a killed batch cannot say which file it was in: node --test prints no
// filename in its TAP. Per file, a cap can only ever mean that file, a kill names it, and the
// per-file wall time is a measured weight rather than an average.
//
// Why the skip reason is on the line. A file that proves nothing because the toolchain is missing
// and a file that proves nothing because of the code are different results, and a bare COMPLETE
// with "# skipped 4" reads like the first while looking like the second.
//
// Why RUU_ZIG is required. On 9 Dec five kit files reported four skips reading "no zig to build
// fb/shim_env.c" because the variable was unset in that shell, and the run was one line away from
// being written up as a partial result. A missing toolchain is a refusal to run, not a skip.
//
// usage:
//   node tools/suite-walk.mjs --list /tmp/all_tests.txt --log /tmp/perfile.log
//   node tools/suite-walk.mjs --only tests/vec_free.test.js --log /tmp/one.log
//   node tools/suite-walk.mjs --list FILE --log LOG --cap 300
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const laneStartedAt = Date.now();
const records = [];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argOf = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const list = argOf('list', '');
const only = argOf('only', '');
const log = argOf('log', join(root, 'suite-walk.log'));
const cap = Number(argOf('cap', '300'));
const perDir = argOf('perdir', join(dirname(log), 'suite-walk-logs'));

// THE CAP IS DERIVED PER FILE FROM A RECORDED MEASUREMENT, NOT A FLAT NUMBER.
// A flat 300 s killed tests/conformance-sweep.test.js while tools/test-lane-weights.json recorded
// 623 s measured for it, so that red named the cap and not the file. The cap for a file is its
// recorded seconds x CAP_FACTOR, never below the --cap floor; a file with no recorded weight takes
// the floor. The cap and the number it came from are printed with every FILE line, so a reader sees
// "cap=1558s from 623s measured (run 48270267218)" and a wrong weight shows up as a wrong cap
// instead of being blamed on the file. When an uncapped run disagrees with a weight by more than
// the margin, the weight in that file is REWRITTEN from the run with its id, not left beside it.
const CAP_FACTOR = 2.5;
let laneWeights = {};
try {
  laneWeights = JSON.parse(readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8'));
} catch {
  laneWeights = {};
}
const recordedSecs = laneWeights.seconds || {};
const weightsRun = laneWeights.measured && laneWeights.measured.run_id
  ? `run ${laneWeights.measured.run_id}`
  : 'no run recorded';
// A FILE RE-MEASURED SINCE THE TABLE'S OWN RUN NAMES ITS OWN RUN. measured.overrides carries the
// file, its seconds and the run and job they came from, because the table's measured.run_id is one
// run for 497 files and a number replaced from a later run would otherwise be printed against the
// old one - the same stale attribution this comment block exists to prevent, one field further in.
const overrideFor = (f) => (laneWeights.measured && laneWeights.measured.overrides && laneWeights.measured.overrides[f]) || null;
const capFor = (f) => {
  const o = overrideFor(f);
  // THE OVERRIDE'S SECONDS SET THE CAP, NOT ONLY THE PROVENANCE. Until this line read the override,
  // measured.overrides carried a re-measurement that nothing used: the cap came from seconds[f] and
  // the printed provenance came from the override, so a file re-measured at 280 s kept a cap built
  // from its old 12.6 s and its kill line named the NEW run beside the OLD number. That is the stale
  // attribution the override block exists to prevent, one field further in, and it is why the walk
  // kept killing tests/std_llvm.test.js after a55e1f0c "fixed" its weight.
  const overrideSecs = o ? Number(o.seconds) : NaN;
  const tableSecs = Number(recordedSecs[f]);
  const measured = Number.isFinite(overrideSecs) && overrideSecs > 0 ? overrideSecs : tableSecs;
  if (!Number.isFinite(measured) || measured <= 0) {
    return { cap, from: `the ${cap}s floor, no recorded weight`, measured: null };
  }
  // An override either names the CI run it came from or says what it is instead. A local measurement
  // has no run to name, and printing the table's global run beside it would attribute the number to a
  // run that never measured it - the same stale attribution measured.overrides exists to prevent.
  // When the override carries no usable seconds the number is the table's, so the table's run is the
  // one that gets named, whatever else the override says.
  const from = measured === overrideSecs && o.run_id
    ? `${measured}s measured x${CAP_FACTOR} (run ${o.run_id} job ${o.job_id})`
    : measured === overrideSecs && o.source
      ? `${measured}s measured x${CAP_FACTOR} (${o.source})`
      : `${measured}s measured x${CAP_FACTOR} (${weightsRun})`;
  return {
    cap: Math.max(cap, Math.round(measured * CAP_FACTOR)),
    from,
    measured,
  };
};

const zig = process.env.RUU_ZIG;
if (!zig || !existsSync(zig)) {
  const msg = `SUITE-WALK ERROR RUU_ZIG is unset or not executable (RUU_ZIG='${zig || ''}'): refusing to walk. A missing toolchain must never look like a code skip.`;
  appendFileSync(log, `${msg}\n`);
  console.error(msg);
  process.exit(2);
}
mkdirSync(perDir, { recursive: true });

const done = new Set();
if (existsSync(log)) {
  for (const line of readFileSync(log, 'utf8').split('\n')) {
    const m = /^FILE (\S+) \d+s rc=\d+ RUU-RUN: COMPLETE - /.exec(line);
    if (m) done.add(m[1]);
  }
}

const files = only ? [only] : readFileSync(list, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
// A path that does not exist is not a skip and not a pass: node --test ignores it silently, prints
// no line for it, and still ends "# fail 0". A walk over a list with a phantom entry therefore
// reports a green over work it did not do, which is the same defect as a skip counted as a pass.
// Every path is checked before the first run, and a missing one stops the walk instead of being
// quietly absent from the tally. Found on 10 Dec: a six-file run that named a file absent from the
// branch reported "25 tests, 25 pass, 0 fail" with the file simply not in the output.
// A LANE IS A SLICE OF THE SAME LIST, chosen from the recorded weights rather than by index, so the
// lanes finish together instead of one lane carrying every slow file. The assignment is computed
// identically on every runner: sort by measured seconds, largest first, and each file goes to the
// lane with the least work so far. Files with no recorded weight get the file's default, which is
// the mean, so a new test is not silently free.
const lane = Number(argOf('lane', '-1'));
const lanes = Number(argOf('lanes', '1'));
if (lane >= 0) {
  if (!(lanes > 0) || lane >= lanes) {
    console.error(`SUITE-WALK ERROR lane ${lane} is not one of ${lanes} lanes`);
    process.exit(2);
  }
  let weights = {};
  try {
    weights = JSON.parse(readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8'));
  } catch {
    weights = {};
  }
  const secs = weights.seconds || {};
  const fallback = Number(weights.default_seconds || 60);
  const load = new Array(lanes).fill(0);
  const assignment = new Map();
  for (const f of [...files].sort((a, b) => (secs[b] ?? fallback) - (secs[a] ?? fallback) || a.localeCompare(b))) {
    let pick = 0;
    for (let i = 1; i < lanes; i++) if (load[i] < load[pick]) pick = i;
    assignment.set(f, pick);
    load[pick] += secs[f] ?? fallback;
  }
  const mine = files.filter((f) => assignment.get(f) === lane);
  console.log(
    `suite-walk: lane ${lane} of ${lanes}, ${mine.length} of ${files.length} files, ` +
      `${Math.round(load[lane])}s predicted (largest lane ${Math.round(Math.max(...load))}s)`,
  );
  files.length = 0;
  files.push(...mine);
  if (files.length === 0) {
    console.log(`suite-walk: lane ${lane} has no files`);
    process.exit(0);
  }
}

const missing = files.filter((f) => !existsSync(join(root, f)));
if (missing.length) {
  const msg = `SUITE-WALK ERROR ${missing.length} of ${files.length} paths do not exist on this tree: ${missing.join(', ')}`;
  appendFileSync(log, `${msg}\n`);
  console.error(msg);
  process.exit(2);
}
let ran = 0, skipped = 0, bad = 0;
for (const f of files) {
  if (done.has(f)) { skipped += 1; continue; }
  const name = f.replace(/^tests\//, '').replace(/\.test\.js$/, '');
  const start = Date.now();
  const { cap: fileCap, from: capFrom, measured: fileWeight } = capFor(f);
  const r = spawnSync(process.execPath, [join(root, 'tests/run-tests.mjs'), f], {
    cwd: root, encoding: 'utf8', timeout: fileCap * 1000, maxBuffer: 64 * 1024 * 1024,
  });
  const secs = Math.round((Date.now() - start) / 1000);
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const killed = r.signal === 'SIGTERM' || r.error?.code === 'ETIMEDOUT';
  // The VERDICT grammar, not the prefix. run-tests.mjs prints `RUU-RUN: <n> files asked, ceiling ...`
  // before it runs anything and `RUU-RUN: COMPLETE - ...` or `RUU-RUN: INCOMPLETE - ...` as its last
  // line. Matching /^RUU-RUN: / and taking the first hit read every file's header as its verdict: the
  // first run of this workflow (48515579588, lane 2 of 4, job 149044829491) reported 110 of 110 files
  // "not COMPLETE" with rc=0 and a wall time on every one - a harness that could not see a completion
  // it was handed 110 times.
  //
  // Matching only the verdict grammar also survives a child reporter interleaving with its parent:
  // taking the LAST /^RUU-RUN: / line would let a child's stray line become the parent's verdict, and a
  // header can never be one here even if it moves. A child that can emit a verdict line is the
  // wrapper's problem and is fixed there, not papered over in the reader.
  const verdicts = [...out.matchAll(/^RUU-RUN: (?:COMPLETE|INCOMPLETE) - .*$/gm)];
  let verdict = verdicts.length ? verdicts[verdicts.length - 1][0].trim() : '';
  // A KILL AT THE CAP IS NOT A FAILING TEST, and the line has to say so or every reader treats it as
  // one. The file was never judged: the harness stopped it. The old text - "NO SUMMARY (exit null,
  // killed at the 300s cap) - killed before its own verdict" - named the cap and then left the reader
  // to work out what that meant, which is how a weight defect sat in the walk's history for five days
  // looking like a broken test. So the line names the recorded weight, the multiplier and the cap it
  // produced, and says in words that the file was not judged.
  if (!verdict) {
    const weight = typeof fileWeight === 'number' && Number.isFinite(fileWeight)
      ? `${fileWeight}s x${CAP_FACTOR} = ${fileCap}s`
      : `no recorded weight, so the ${fileCap}s floor`;
    verdict = killed
      ? `RUU-RUN: NOT JUDGED - the harness killed this file at its ${fileCap}s cap after ${secs}s (cap from ${weight}, ${capFrom}). The file produced no verdict, so this is a WEIGHT DEFECT in tools/test-lane-weights.json, not a failing test: re-measure the file and record the number with its run.`
      : `RUU-RUN: NO SUMMARY (exit ${r.status}) - the file exited without a verdict and was not killed at its ${fileCap}s cap (cap from ${weight}, ${capFrom})`;
  }
  // A skip is not always a line of its own: node prints `ok 3 - name # SKIP reason` inline, and a
  // run whose only skip is inline still summarises as `# skipped 0` and `# fail 0`. Counting only
  // lines that begin with "# SKIP" misses every one of those, which is how four skipped kit files
  // read as a green run on 9 Dec. Both forms are counted here, and the summary number is used when
  // it is larger.
  const inline = [...out.matchAll(/# SKIP[ :]*(.+)$/gm)].map((m) => m[1].trim()).filter(Boolean);
  const summarised = Number((out.match(/^# skipped (\d+)$/m) || [0, 0])[1]) || 0;
  const reasons = [...new Set(inline)];
  const skips = Math.max(reasons.length, summarised);
  if (skips > 0) verdict += ` skipped=${skips} reason="${reasons.length ? reasons.join('; ') : 'unnamed'}"`;
  appendFileSync(join(perDir, `${name}.log`), out);
  appendFileSync(log, `FILE ${f} ${secs}s rc=${r.status} cap=${fileCap}s from ${capFrom} ${verdict}\n`);
  // The log file lives in the runner's temp directory and dies with the job. A job killed at
  // its timeout-minutes runs no further step, so the upload and the summary never happen and
  // the count is unrecoverable. The job log is kept, so the same line goes there too: a kill
  // then reads "last started X" instead of "unknown".
  console.log(`FILE ${f} ${secs}s rc=${r.status} cap=${fileCap}s from ${capFrom} ${verdict}`);
  ran += 1;
  // THE PER-FILE RECORD, AS DATA. A weight in tools/test-lane-weights.json is supposed to be a
  // measurement, and the only place a measurement of this file exists is this run. Written as
  // JSON so tools/record-lane-weights.mjs can refuse to record a number from a run in which the
  // file did not do the work - the table's 484 weights all rest on one run whose per-file evidence
  // nobody kept, and tests/std_llvm.test.js carries 12.6s against a 280s measurement because of it.
  records.push({ file: f, secs, status: r.status, verdict, complete: /RUU-RUN: COMPLETE - /.test(verdict), skipped: skips, cap: fileCap, capFrom });
  if (!/RUU-RUN: COMPLETE - /.test(verdict)) bad += 1;
}
// The count is compared with the list, not trusted on its own: every file either ran or was skipped
// as already COMPLETE, and the two together have to be the whole list.
if (ran + skipped !== files.length) {
  const msg = `SUITE-WALK ERROR ran ${ran} + skipped ${skipped} is not the ${files.length} files asked for`;
  appendFileSync(log, `${msg}\n`);
  console.error(msg);
  process.exit(2);
}
// WHEN THIS LANE RAN, IN ITS OWN OUTPUT. A scheduled run's timestamp is the time GitHub MEANT to start
// it, and this repository's scheduled runs arrive 6 to 23 hours late (measured across ten days and
// every workflow), so a lane record dated 16 Dec can be a reading taken late on the 16th. Anyone
// comparing that record to a commit is comparing it to the wrong tree; this line says when the lane
// actually started and finished.
console.log(`suite-walk: lane ${lane} started ${new Date(laneStartedAt).toISOString()} finished ${new Date().toISOString()} after ${((Date.now() - laneStartedAt) / 1000).toFixed(0)}s`);
// The artifact a weight recorder reads. It is written even when the lane has failures, because a
// failed run is exactly when somebody needs to know which files did the work.
const recordPath = `${log}.json`;
writeFileSync(recordPath, JSON.stringify({ lane, started_at: new Date(laneStartedAt).toISOString(), finished_at: new Date().toISOString(), ran, bad, files: records }, null, 1) + '\n');
console.log(`suite-walk: per-file record ${recordPath} (${records.length} file(s), ${records.filter((x) => x.complete && x.skipped === 0).length} usable as a weight)`);
console.log(`suite-walk: ran ${ran}, skipped ${skipped} already COMPLETE, ${bad} not COMPLETE, of ${files.length} asked for, log ${log}`);
process.exit(bad ? 1 : 0);

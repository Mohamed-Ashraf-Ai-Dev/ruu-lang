#!/usr/bin/env node
// Compute the test lanes from measured per-file cost, and prove the union of the lanes is the tree.
//
//   node tools/test-lanes.mjs --lanes 2 --summary                  what the split costs, per lane
//   node tools/test-lanes.mjs --lanes 2 --lane 0 --list            the files lane 0 runs, one per line
//   node tools/test-lanes.mjs --lanes 2 --lane 0 --counts lane.tap --files lane.files --out lane.json
//   node tools/test-lanes.mjs --lanes 2 --check --records DIR      the union check, over the lanes' records
//
// The pool is every tests/*.test.js that has no job of its own. It is computed here and nowhere else,
// so a lane cannot be handed a list written by hand that drifts from the tree, and the check in the
// gate job recomputes the same set from the same tree.
//
// The partition is longest-processing-time first over the per-file seconds in
// tools/test-lane-weights.json, which were measured from a real run (see measured.* in that file).
// Equal halves matter because the lanes run at the same time on separate runners: the run costs the
// slower lane, so a 4:1 split would waste three quarters of one runner.
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = join(ROOT, 'tests');
const WEIGHTS_FILE = join(ROOT, 'tools', 'test-lane-weights.json');

// Files that have a job of their own, matched on the exact basename: bridge_jvm runs in `bridge
// harness (jvm)`, std_differential in `std differential 1 of 3`, and kitfont_device in `kitfont
// device artifact (node 22)`, which builds the APK that suite reads and hands it over in RUU_APK,
// and sdl in `sdl3 archive (node 22)`, which builds the vendored SDL3 archive that suite links. Matching the exact name rather
// than a substring is deliberate: a new file whose name merely contains one of these would run here
// instead of being silently excluded from every job.
// MEMBERSHIP MEANS "NO LANE COLLECTS THIS FILE, SO ITS OWN JOB MUST CARRY THE TRIGGER".
// The set is exactly the list of suites nothing else can run - and for a while it read as the
// opposite, a list of files that were handled. kitfont_device.test.js and sdl.test.js had jobs that
// did not run on a pull request at all, so for a time the only runner for both was a nightly and a
// main push. A file added here needs its own job to run on a pull request (path-filtered, via the
// `changes` job in ci.yml) or the file is covered by nothing on the event that matters most.
const OWN_JOB = new Set(['bridge_jvm.test.js', 'std_differential.test.js', 'kitfont_device.test.js', 'sdl.test.js']);

function flag(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

function fail(message, annotate = false) {
  console.error(`${annotate ? '::error::' : ''}test-lanes: ${message}`);
  process.exit(1);
}

// A records directory that is not there, or that holds no record, is NOT a failing test: the lane
// step never wrote one, so nothing was measured. A job that concludes the way a failing test does
// sends the next person to read a log that does not exist and tells the history a test failed when no
// test ran, so this path says which path is missing and says plainly that nothing ran.
function failNoRecords(dir, detail) {
  fail(
    `no lane records under ${dir}${detail ? ` (${detail})` : ''}, so NO TEST RAN in this job. ` +
      'This is not a failing test: either the lanes wrote no record, or --records points somewhere ' +
      'other than where they wrote. Each lane writes <dir>/lane-<n>.json and the union check reads ' +
      'only that directory.',
    true,
  );
}

function pool() {
  const files = readdirSync(TEST_DIR)
    .filter((f) => f.endsWith('.test.js') && !OWN_JOB.has(f))
    .map((f) => `tests/${f}`)
    .sort();
  if (files.length === 0) fail('the pool is empty, which cannot be right');
  return files;
}

function weights() {
  if (!existsSync(WEIGHTS_FILE)) fail(`missing ${WEIGHTS_FILE}`);
  const w = JSON.parse(readFileSync(WEIGHTS_FILE, 'utf8'));
  if (!w.seconds || typeof w.seconds !== 'object') fail(`${WEIGHTS_FILE} has no seconds map`);
  return w;
}

// A POSITIVE number is a measurement. ANYTHING ELSE IS UNKNOWN, and unknown takes default_seconds.
//
// This used to read a 0 as "its time is inside a neighbour's figure, so the lane total stays exact",
// and 69 of the 484 weights are 0. That is not a measurement: a 0 in this table came from a file the
// recording run did not time, and sharding it as free is a guess that the file costs nothing - the
// same guess that made a 12.6 s entry stand for a 280 s file. A number with no measurement behind it
// is worse than a missing one, because a missing one takes the default and a wrong one sizes a lane.
function cost(file, w) {
  const s = w.seconds[file];
  if (typeof s === 'number' && s > 0) return s;
  return w.default_seconds;
}

// Longest processing time first, ties broken by path so the same tree always gives the same lanes.
function partition(lanes, w) {
  const files = pool();
  const items = files
    .map((f) => ({ f, s: cost(f, w) }))
    .sort((a, b) => b.s - a.s || (a.f < b.f ? -1 : 1));
  const bins = Array.from({ length: lanes }, () => ({ files: [], seconds: 0 }));
  for (const it of items) {
    let best = 0;
    for (let i = 1; i < bins.length; i++) if (bins[i].seconds < bins[best].seconds) best = i;
    bins[best].files.push(it.f);
    bins[best].seconds += it.s;
  }
  for (const b of bins) b.files.sort();
  return { bins, files, measured: files.filter((f) => typeof w.seconds[f] === 'number').length };
}

function laneCount() {
  const n = Number(flag('lanes', '2'));
  if (!Number.isInteger(n) || n < 1 || n > 8) fail('--lanes must be an integer from 1 to 8');
  return n;
}

function tapCounts(path) {
  if (!existsSync(path)) return { tests: null, pass: null, fail: null, skipped: null, complete: false, why: 'no TAP file' };
  const text = readFileSync(path, 'utf8');
  const num = (re) => {
    const m = text.match(re);
    return m ? Number(m[1]) : null;
  };
  // The wrapper runs ONE FILE PER CHILD now, so the lane's TAP holds a summary block per file and
  // there is no longer a single aggregate `# tests` line to read. Two numbers are taken instead and
  // required to agree: the wrapper's own final line, which it tallies as it goes, and the sum of the
  // per-file summaries the lane printed. Either alone is a number nobody checked - reading only the
  // first block is how a lane of 3734 tests reported 14, the first file's count, in a shape that
  // looked like a total.
  const sum = (re) => {
    let n = 0;
    let seen = false;
    for (const m of text.matchAll(re)) { n += Number(m[1]); seen = true; }
    return seen ? n : null;
  };
  const tally = text.match(/^RUU-RUN: COMPLETE - (\d+) tests, (\d+) fail, (\d+) files asked$/m);
  const complete = /^RUU-RUN: COMPLETE/m.test(text);
  const incomplete = (text.match(/^RUU-RUN: INCOMPLETE.*$/m) || [null])[0];
  const summed = { tests: sum(/^# tests (\d+)$/gm), pass: sum(/^# pass (\d+)$/gm), fail: sum(/^# fail (\d+)$/gm), skipped: sum(/^# skipped (\d+)$/gm) };
  // PER-FILE COUNTS, because a total alone cannot say WHICH FILE LOST CASES. The wrapper starts each
  // file with "RUU-RUN: start <file>", so the `# tests` lines are read inside those sections and each
  // count is attributed to the file it belongs to. Without this a lane that quietly ran 40 fewer cases
  // is a number, and the guard that should name the file can only print the delta.
  const perFile = {};
  {
    let current = null;
    for (const line of text.split('\n')) {
      const st = line.match(/^RUU-RUN: start (\S+)$/);
      if (st) { current = st[1]; continue; }
      const t = line.match(/^# tests (\d+)$/);
      if (t && current) perFile[current] = Number(t[1]);
    }
  }
  // A lane with no COMPLETE line did not finish. Its TAP is partial output, so it is NOT counted by
  // falling back to the sum - a lane that never reached its own end cannot be counted by reading what
  // it managed to print, which is the whole reason this wrapper exists.
  const tests = tally ? Number(tally[1]) : null;
  const disagree = !tally
    ? 'no RUU-RUN COMPLETE line, so this lane never reached its own end; its TAP is partial output and is not counted'
    : summed.tests !== null && summed.tests !== Number(tally[1])
      ? `the wrapper tallied ${tally[1]} tests and the per-file summaries add to ${summed.tests}; one of the two is wrong and neither is a pass`
      : null;
  return {
    tests,
    pass: summed.pass,
    fail: tally ? Number(tally[2]) : summed.fail,
    skipped: summed.skipped,
    // A lane whose two counts disagree is not complete, whatever its exit status said: the record is
    // the lane's own report and its own output telling different stories.
    complete: complete && !disagree,
    why: disagree || (complete ? null : incomplete || 'no RUU-RUN summary line, so the run never reached its own end'),
    per_file: perFile,
  };
}

function summary() {
  const n = laneCount();
  const w = weights();
  const { bins, files, measured } = partition(n, w);
  const total = bins.reduce((a, b) => a + b.seconds, 0);
  console.log(`pool: ${files.length} files (${measured} named in the weights table, ${files.length - measured} new since the measurement at the ${w.default_seconds}s default)`);
  console.log(`measured in run ${w.measured?.run_id ?? '?'} job ${w.measured?.job_id ?? '?'} at ${(w.measured?.head_sha ?? '?').slice(0, 8)}`);
  console.log('');
  console.log('| lane | files | predicted |');
  console.log('| --- | --- | --- |');
  for (let i = 0; i < bins.length; i++) {
    console.log(`| ${i} | ${bins[i].files.length} | ${(bins[i].seconds / 60).toFixed(1)} min |`);
  }
  const slowest = Math.max(...bins.map((b) => b.seconds));
  console.log('');
  console.log(`total ${(total / 60).toFixed(1)} min of test time; the run costs the slowest lane, ${(slowest / 60).toFixed(1)} min, before setup`);
  console.log('predicted is arithmetic from the measured per-file seconds, not a measured wall clock');
}

function counts() {
  const tap = flag('counts');
  const filesFile = flag('files');
  const out = flag('out');
  const lane = Number(flag('lane', '0'));
  const n = laneCount();
  if (!tap || tap === true) fail('--counts needs a TAP path');
  if (!filesFile || filesFile === true) fail('--files needs the path of the list this lane ran');
  if (!out || out === true) fail('--out needs a path to write the record to');
  if (!existsSync(filesFile)) {
    fail(`the list of files this lane ran is not at ${filesFile}, so these counts cannot say what ran. That is not a failing test: the step that lists the lane did not write that file.`, true);
  }
  const files = readFileSync(filesFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const c = tapCounts(tap);
  const record = { lane, lanes: n, files, tests: c.tests, pass: c.pass, fail: c.fail, skipped: c.skipped, complete: c.complete, why: c.why, per_file: c.per_file };
  writeFileSync(out, `${JSON.stringify(record, null, 1)}\n`);
  console.log(`lane ${lane}: ${files.length} files, tests ${c.tests}, pass ${c.pass}, fail ${c.fail}, skipped ${c.skipped}, complete ${c.complete}`);
  if (c.why) console.log(`lane ${lane}: ${c.why}`);
}

function recordFiles(dir, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (e) {
    failNoRecords(dir, e.code || e.message);
  }
  for (const entry of entries) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) recordFiles(p, acc);
    else if (entry.endsWith('.json')) acc.push(p);
  }
  return acc;
}

function check() {
  const dir = flag('records');
  const n = laneCount();
  if (!dir || dir === true) fail('--check needs --records DIR');
  if (!existsSync(dir)) failNoRecords(dir, 'the directory does not exist');
  const w = weights();
  const { bins, files } = partition(n, w);
  const recordPaths = recordFiles(dir);
  if (recordPaths.length === 0) failNoRecords(dir, 'the directory exists but holds no .json record');
  const records = recordPaths.map((p) => {
    try {
      return JSON.parse(readFileSync(p, 'utf8'));
    } catch (e) {
      fail(`${p} is not JSON: ${e.message}`);
    }
  });
  const errors = [];
  const warnings = [];
  const byLane = new Map();
  for (const r of records) {
    if (typeof r.lane !== 'number') {
      errors.push(`a record has no lane number: ${JSON.stringify(r).slice(0, 120)}`);
      continue;
    }
    if (byLane.has(r.lane)) errors.push(`lane ${r.lane} reported twice`);
    byLane.set(r.lane, r);
  }
  const ran = new Map();
  for (let lane = 0; lane < n; lane++) {
    const r = byLane.get(lane);
    if (!r) {
      errors.push(`lane ${lane} left no record, so nothing proves it ran anything`);
      continue;
    }
    const expected = bins[lane].files.slice().sort().join('\n');
    const got = (Array.isArray(r.files) ? r.files.slice().sort() : []).join('\n');
    if (expected !== got) {
      const missing = bins[lane].files.filter((f) => !(r.files || []).includes(f));
      const extra = (r.files || []).filter((f) => !bins[lane].files.includes(f));
      errors.push(
        `lane ${lane} did not run the set this tree computes for it` +
          (missing.length ? `; it did not run: ${missing.slice(0, 10).join(', ')}` : '') +
          (extra.length ? `; it ran what is not its own: ${extra.slice(0, 10).join(', ')}` : ''),
      );
    }
    if (r.complete !== true) errors.push(`lane ${lane} did not complete: ${r.why || 'no reason recorded'}`);
    if (r.fail !== 0) errors.push(`lane ${lane} recorded ${r.fail} failing test(s)`);
    for (const f of r.files || []) {
      if (ran.has(f)) errors.push(`${f} ran in lane ${ran.get(f)} and again in lane ${lane}`);
      ran.set(f, lane);
    }
  }
  for (const f of files) if (!ran.has(f)) errors.push(`no lane ran ${f}`);
  for (const f of ran.keys()) if (!files.includes(f)) errors.push(`${f} is not in this tree's pool but a lane ran it`);
  const sum = records.reduce((a, r) => a + (typeof r.tests === 'number' ? r.tests : 0), 0);
  // THE BASELINE IS THE WALK'S PER-FILE COUNTS WHEN THE TABLE HAS THEM, because a per-file record can
  // answer the question a total cannot: which file lost cases. The two numbers in test_counts are kept
  // as the historical record of the run that first set the floor.
  const perFileBase = w.measured?.per_file_counts || {};
  const baseline = Object.keys(perFileBase).length
    ? Object.values(perFileBase).reduce((a, n) => a + n, 0)
    : (w.measured?.test_counts?.wasm ?? 0) + (w.measured?.test_counts?.rest ?? 0);
  // The floor is a floor, not an equality: the file-union check cannot see a file that ran but whose
  // cases were not counted, and a dynamic count cannot be pinned to the test. 99.5% of the recorded
  // baseline is the bar; the number and the reason live in tools/test-lane-weights.json.
  const floor = typeof w.count_floor?.value === 'number' ? w.count_floor.value : Math.floor(baseline * 0.995);
  console.log('| lane | files | tests | pass | fail | complete |');
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (let lane = 0; lane < n; lane++) {
    const r = byLane.get(lane) || {};
    console.log(`| ${lane} | ${(r.files || []).length} | ${r.tests} | ${r.pass} | ${r.fail} | ${r.complete} |`);
  }
  console.log('');
  const unionLine = `union: ${ran.size} of ${files.length} files in this tree's pool, ${sum} tests in total, floor ${floor} against a recorded ${baseline}`;
  // WHICH FILE LOST CASES, not only how many. A count that falls can be a retired test or a lost case,
  // and a guard that cannot tell them apart gets raised and lowered by hand until it means nothing. So
  // every file whose count is below the walk's is named with both numbers, and a file that left the
  // tree entirely is named as gone rather than being silently absorbed into a total.
  const sawPerFile = new Map();
  for (const r of records) for (const [f, n] of Object.entries(r.per_file || {})) sawPerFile.set(f, n);
  const lost = [];
  if (Object.keys(perFileBase).length) {
    for (const [f, n] of Object.entries(perFileBase)) {
      if (!existsSync(join(ROOT, f))) continue; // a file retired from the tree is not a lost case
      const got = sawPerFile.get(f);
      if (got === undefined) lost.push(`${f}: recorded ${n} tests, this run reported none`);
      else if (got < n) lost.push(`${f}: ${n} recorded, ${got} this run (${n - got} fewer)`);
    }
  }
  const lostLine = lost.length
    ? `per-file against run ${w.measured?.run_id ?? '?'}: ${lost.slice(0, 12).join('; ')}${lost.length > 12 ? `; and ${lost.length - 12} more` : ''}`
    : '';
  if (baseline && sum <= floor) {
    errors.push(`the lanes report ${sum} tests against the ${baseline} recorded with the measurement, which is at or below the floor of ${floor}. That many missing cases is a file whose tests were not counted, not churn: read the lane TAPs before believing this run.${lostLine ? ` ${lostLine}.` : ''}`);
  } else if (baseline && sum < baseline) {
    warnings.push(`the lanes report ${sum} tests where the measurement recorded ${baseline}; ${baseline - sum} fewer, above the floor of ${floor}, so this warns and does not fail.${lostLine ? ` ${lostLine}.` : ''}`);
  }
  for (const warning of warnings) console.log(`::warning::${warning}`);
  for (const error of errors) console.log(`::error::${error}`);
  // THE ANSWER IS THE LAST NUMBER, on both paths. The union line is the count a reader wants, so it
  // prints after the warnings and errors that explain it: on a failing run the problem count is last,
  // on a passing run the union line is, and the sentence below carries no number at all.
  if (errors.length) {
    console.log(unionLine);
    console.log(`test-lanes: ${errors.length} problem(s) with the lane union`);
    process.exit(1);
  }
  console.log(unionLine);
  console.log('test-lanes: the union of the lanes is this tree exactly once');
}

const mode = process.argv.includes('--summary')
  ? 'summary'
  : process.argv.includes('--check')
    ? 'check'
    : process.argv.includes('--counts')
      ? 'counts'
      : process.argv.includes('--list')
        ? 'list'
        : null;

if (mode === 'summary') summary();
else if (mode === 'counts') counts();
else if (mode === 'check') check();
else if (mode === 'list') {
  const n = laneCount();
  const lane = Number(flag('lane', '0'));
  if (!Number.isInteger(lane) || lane < 0 || lane >= n) fail(`--lane must be an integer from 0 to ${n - 1}`);
  const { bins } = partition(n, weights());
  console.log(bins[lane].files.join('\n'));
} else {
  fail('say what you want: --summary, --list, --counts or --check');
}

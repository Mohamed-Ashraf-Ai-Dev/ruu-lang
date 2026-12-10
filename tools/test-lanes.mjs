#!/usr/bin/env node
// Compute the test lanes from measured per-file cost, and prove the union of the lanes is the tree.
//
//   node tools/test-lanes.mjs --lanes 2 --summary                  what the split costs, per lane
//   node tools/test-lanes.mjs --lanes 2 --lane 0 --list            the files lane 0 runs, one per line
//   node tools/test-lanes.mjs --lanes 2 --lane 0 --run --files lane.files --tap lane.tap --out lane.json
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
import { spawn } from 'node:child_process';
import os from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DIR = join(ROOT, 'tests');
const WEIGHTS_FILE = join(ROOT, 'tools', 'test-lane-weights.json');

// Files that have a job of their own, matched on the exact basename: bridge_jvm runs in `bridge
// harness (jvm)` and std_differential in `std differential 1 of 3`. Matching the exact name rather
// than a substring is deliberate: a new file whose name merely contains one of these would run here
// instead of being silently excluded from every job.
const OWN_JOB = new Set(['bridge_jvm.test.js', 'std_differential.test.js']);

function flag(name, fallback = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

function fail(message) {
  console.error(`test-lanes: ${message}`);
  process.exit(1);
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

// A file named in the table has the cost measured for it, including 0: a 0 means its time is inside a
// neighbour's figure, because the TAP names tests and not files, and the lane total stays exact. A file
// the table does not name is new since the measurement, so it takes default_seconds and still moves the
// split instead of counting as free.
function cost(file, w) {
  const s = w.seconds[file];
  if (typeof s === 'number') return Math.max(0, s);
  const measuredPool = new Set(w.measured?.pool || []);
  return measuredPool.has(file) ? 0 : w.default_seconds;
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
  const complete = /^RUU-RUN: COMPLETE/m.test(text);
  const incomplete = (text.match(/^RUU-RUN: INCOMPLETE.*$/m) || [null])[0];
  return {
    tests: num(/^# tests (\d+)$/m),
    pass: num(/^# pass (\d+)$/m),
    fail: num(/^# fail (\d+)$/m),
    skipped: num(/^# skipped (\d+)$/m),
    complete,
    why: complete ? null : incomplete || 'no RUU-RUN summary line, so the run never reached its own end',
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
  const files = readFileSync(filesFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const c = tapCounts(tap);
  const record = { lane, lanes: n, files, tests: c.tests, pass: c.pass, fail: c.fail, skipped: c.skipped, complete: c.complete, why: c.why };
  writeFileSync(out, `${JSON.stringify(record, null, 1)}\n`);
  console.log(`lane ${lane}: ${files.length} files, tests ${c.tests}, pass ${c.pass}, fail ${c.fail}, skipped ${c.skipped}, complete ${c.complete}`);
  if (c.why) console.log(`lane ${lane}: ${c.why}`);
}

// Run this lane's files, one wrapper process per file, and record what each one cost.
//
// The TAP names tests and not files, so a single `node --test` over the whole lane cannot say which
// file spent the minutes. The first two-lane run drifted 3.2 minutes over its prediction on one lane
// and 7.2 under on the other, with no way to name the file responsible - which is the defect this
// closes. Each file goes through the same tests/run-tests.mjs wrapper the lane used before, so the
// completeness contract is unchanged; the wrapper is just invoked per file so its wall clock can be
// attributed to the file that spent it.
//
// The record carries the per-file seconds and the per-file counts it read, so the next rebalance can
// be computed from measured times instead of a snapshot, and a file with no measured weight is printed
// with its real time rather than taking the default silently.
// One file's TAP cannot be concatenated raw: each carries its own plan, its own summary block and its
// own RUU-RUN line, so a reader that takes the first of each would see only the first file. Those
// per-file headers are stripped here and one merged plan and summary are written at the end, which is
// the shape a single `node --test` over the lane produced, so the counts and the completeness check
// keep meaning what they meant.
function stripTap(text) {
  const kept = text
    .split('\n')
    .filter((l) => !/^TAP version \d+$/.test(l))
    .filter((l) => !/^1\.\.\d+$/.test(l))
    .filter((l) => !/^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/.test(l))
    .filter((l) => !/^RUU-RUN: /.test(l));
  return `${kept.join('\n').replace(/\n+$/, '')}\n`;
}

// One file, through the same wrapper the lane used before, with its output kept for the merged TAP.
function runOne(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['tests/run-tests.mjs', file, '--', '--test-reporter=tap'], {
      cwd: ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.on('error', (e) => resolve({ text: `${text}\nRUU-RUN: INCOMPLETE spawn failed: ${e.message}\n`, code: 1 }));
    child.on('close', (code) => resolve({ text, code: code ?? 1 }));
  });
}

// Run this lane's files and record what each one cost.
//
// The TAP names tests and not files, so a single `node --test` over the whole lane cannot say which
// file spent the minutes. The first two-lane run drifted 3.2 minutes over its prediction on one lane
// and 7.2 under on the other, with no way to name the file responsible, which is the defect this
// closes. Each file still goes through the same tests/run-tests.mjs wrapper, so the completeness
// contract is unchanged; the wrapper is invoked per file so its wall clock can be attributed to the
// file that spent it.
//
// Files run concurrently, up to one per available CPU, because that is how `node --test` ran them
// before: serialising them would trade a measured lane for an hours-long one. The seconds recorded
// are therefore contended wall seconds, measured the way the lane will be measured in CI, which is
// the right basis for a split whose lanes run at the same time on separate runners.
async function run() {
  const filesFile = flag('files');
  const tap = flag('tap');
  const out = flag('out');
  const lane = Number(flag('lane', '0'));
  const n = laneCount();
  if (!filesFile || filesFile === true) fail('--run needs --files with the list this lane runs');
  if (!tap || tap === true) fail('--run needs --tap for the TAP it writes');
  if (!out || out === true) fail('--run needs --out for the record it writes');
  const files = readFileSync(filesFile, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  if (files.length === 0) fail(`${filesFile} lists no files`);
  const w = weights();
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const jobs = Math.max(1, Number(flag('jobs', String(cpus))));
  const started = Date.now();
  const done = new Array(files.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= files.length) return;
      const f = files[i];
      const t0 = process.hrtime.bigint();
      const r = await runOne(f);
      const seconds = Number((process.hrtime.bigint() - t0) / 1000000n) / 1000;
      done[i] = { file: f, seconds, text: r.text, code: r.code };
      console.log(`${seconds.toFixed(1).padStart(7)}s  ${f}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));

  let tests = 0;
  let pass = 0;
  let failed = 0;
  let skipped = 0;
  let why = null;
  const blocks = [];
  const times = [];
  for (const d of done) {
    const text = d.text;
    const num = (re) => {
      const m = text.match(re);
      return m ? Number(m[1]) : 0;
    };
    const t = num(/^# tests (\d+)$/m);
    const p = num(/^# pass (\d+)$/m);
    const fl = num(/^# fail (\d+)$/m);
    const sk = num(/^# skipped (\d+)$/m);
    tests += t;
    pass += p;
    failed += fl;
    skipped += sk;
    const complete = /^RUU-RUN: COMPLETE/m.test(text);
    if (!complete && why === null) {
      const inc = (text.match(/^RUU-RUN: INCOMPLETE.*$/m) || [null])[0];
      why = `${d.file}: ${inc || 'no RUU-RUN summary line, so the run never reached its own end'}`;
    }
    blocks.push(stripTap(text));
    times.push({ file: d.file, seconds: Number(d.seconds.toFixed(1)), tests: t, fail: fl });
  }
  const wall = Number(((Date.now() - started) / 1000).toFixed(1));
  const ranked = [...times].sort((a, b) => b.seconds - a.seconds);
  const unmeasured = ranked.filter((x) => typeof w.seconds[x.file] !== 'number');
  console.log('');
  console.log(`slowest files in lane ${lane} (${jobs} at a time, wall ${wall}s):`);
  for (const x of ranked.slice(0, 10)) console.log(`  ${x.seconds.toFixed(1).padStart(7)}s  ${x.file}`);
  if (unmeasured.length) {
    console.log('');
    console.log(`${unmeasured.length} file(s) have no measured weight, so the split used the ${w.default_seconds}s default. Their real times:`);
    for (const x of unmeasured) console.log(`  ${x.seconds.toFixed(1).padStart(7)}s  ${x.file}`);
  }
  const merged = [
    'TAP version 13',
    `1..${tests}`,
    `# tests ${tests}`,
    `# pass ${pass}`,
    `# fail ${failed}`,
    `# skipped ${skipped}`,
    why === null ? 'RUU-RUN: COMPLETE' : `RUU-RUN: INCOMPLETE ${why}`,
  ];
  writeFileSync(tap, `${blocks.join('')}${merged.join('\n')}\n`);
  const record = {
    lane,
    lanes: n,
    files,
    tests,
    pass,
    fail: failed,
    skipped,
    complete: why === null && failed === 0,
    why,
    wall_seconds: wall,
    jobs,
    times,
    unmeasured,
  };
  writeFileSync(out, `${JSON.stringify(record, null, 1)}\n`);
  console.log('');
  console.log(`lane ${lane}: ${files.length} files, tests ${tests}, pass ${pass}, fail ${failed}, skipped ${skipped}, wall ${wall}s, complete ${record.complete}`);
  if (why) console.log(`lane ${lane}: ${why}`);
  if (!record.complete) process.exitCode = 1;
}

function recordFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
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
  const w = weights();
  const { bins, files } = partition(n, w);
  const records = recordFiles(dir).map((p) => {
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
  const baseline = (w.measured?.test_counts?.wasm ?? 0) + (w.measured?.test_counts?.rest ?? 0);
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
  console.log(`union: ${ran.size} of ${files.length} files in this tree's pool, ${sum} tests in total, floor ${floor} against a recorded ${baseline}`);
  if (baseline && sum <= floor) {
    errors.push(`the lanes report ${sum} tests against the ${baseline} recorded with the measurement, which is at or below the floor of ${floor} (99.5%). That many missing cases is a file whose tests were not counted, not churn: read the lane TAPs before believing this run.`);
  } else if (baseline && sum < baseline) {
    warnings.push(`the lanes report ${sum} tests where the measurement recorded ${baseline}; ${baseline - sum} fewer, above the floor of ${floor}, so this warns and does not fail.`);
  }
  for (const warning of warnings) console.log(`::warning::${warning}`);
  for (const error of errors) console.log(`::error::${error}`);
  if (errors.length) {
    console.log(`test-lanes: ${errors.length} problem(s) with the lane union`);
    process.exit(1);
  }
  console.log('test-lanes: the union of the lanes is this tree exactly once');
}

const mode = process.argv.includes('--summary')
  ? 'summary'
  : process.argv.includes('--run')
    ? 'run'
    : process.argv.includes('--check')
    ? 'check'
    : process.argv.includes('--counts')
      ? 'counts'
      : process.argv.includes('--list')
        ? 'list'
        : null;

if (mode === 'summary') summary();
else if (mode === 'run') await run();
else if (mode === 'counts') counts();
else if (mode === 'check') check();
else if (mode === 'list') {
  const n = laneCount();
  const lane = Number(flag('lane', '0'));
  if (!Number.isInteger(lane) || lane < 0 || lane >= n) fail(`--lane must be an integer from 0 to ${n - 1}`);
  const { bins } = partition(n, weights());
  console.log(bins[lane].files.join('\n'));
} else {
  fail('say what you want: --summary, --list, --run, --counts or --check');
}

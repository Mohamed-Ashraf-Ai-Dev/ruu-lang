#!/usr/bin/env node
// One shard of the node test battery, and the check that every shard of it ran.
//
//   node tools/test-shard.mjs --expected [--shards N]
//   node tools/test-shard.mjs --plan --shard k --shards N
//   node tools/test-shard.mjs --run  --shard k --shards N
//   node tools/test-shard.mjs --verify <dir> --shards N --run-id <id> --repo <owner/name>
//   node tools/test-shard.mjs --measure [--jobs N]
//
// The battery that used to be one job is split by measured cost, not by file count: on runs
// 47647009370 and 47633234665 the top ten files were 36% of the work and the heaviest file was
// 9.7%, so a count split leaves one shard with the expensive files and another with the cheap
// ones. `tests/shard-weights.json` carries each file's measured seconds; the split is a pure
// function of that file, the shard count and the file list, so the same tree always names the
// same shard for a failure.
//
// Two things are deliberately not a plain file split:
//
//   * The wasm suites cannot run beside anything else (they spawn zig cc and a browser per case,
//     and a 4-core runner starves them), so a shard that owns one runs it alone, serially, and
//     its cost is counted at full weight instead of a third.
//   * One test, `every conformance program the wasm backend accepts matches ruu run`, was 693 s
//     of the wasm lane's 1,260 s. It already takes RUU_SWEEP_SHARD=k/n, so every shard runs that
//     one test with its own slice and the union of the slices is the whole sweep. The shard that
//     owns the file runs it whole with its slice set, so the file's other tests run exactly once.
//
// A shard writes shard-<k>.json with its counts and the files it ran. --verify reads every
// shard's report back and fails when one is missing, when the union of the files is not the
// whole list, when a sweep slice is missing, or when a shard that the run claims to have run is
// not a success in the run's own job list. That is the gate: a shard that did not run is a
// failure, not a smaller gate.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, openSync, closeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { failuresWithDetail } from './tap-detail.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEIGHTS = join(ROOT, 'tests', 'shard-weights.json');
// The rest lane's parallelism on a 4-vCPU hosted runner: node runs availableParallelism() - 1
// files at once, and the two measured runs averaged 2.90. A file's weight is divided by this to
// become wall time; the weights file records the number so the model is not a constant in code.
const DEFAULT_PARALLELISM = 3;
// A file that is not in the weights file has never been measured. It is not free: an unmeasured
// file is charged this much and named on stderr, so a new test file lands in a shard with room
// rather than in whichever shard happens to be lightest.
const UNMEASURED_SECONDS = 5;

const args = process.argv.slice(2);
const flag = (name, dflt = null) => {
  // Both spellings, because the usage line at the top of this file documents `--shard k` and the
  // workflow passes `--shard=k`. A parser that understood only one of them died on its own command
  // line, in argument parsing, before a single test ran - and a hand-typed `--plan --shard 3
  // --shards 8` is what verified it, so the mismatch was invisible from here.
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq !== undefined) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const has = (name) => args.includes(`--${name}`);

function die(msg) {
  console.error(`test-shard: ${msg}`);
  process.exit(2);
}

function loadWeights() {
  if (!existsSync(WEIGHTS)) die(`${WEIGHTS} is missing, so no shard can be balanced`);
  const w = JSON.parse(readFileSync(WEIGHTS, 'utf8'));
  if (!w.files || typeof w.files !== 'object') die(`${WEIGHTS} has no files map`);
  return w;
}

// Every test file the gate must run. bridge_jvm and std_differential have their own jobs, so they
// are not here; the wasm files are, and are placed by their own rule.
const EXCLUDED = /bridge_jvm|std_differential/;
function expectedFiles() {
  const all = readdirSync(join(ROOT, 'tests'))
    .filter((f) => f.endsWith('.test.js'))
    .map((f) => `tests/${f}`)
    .filter((f) => !EXCLUDED.test(f))
    .sort();
  if (!all.length) die('no test files found under tests/');
  return all;
}

function wasmFiles(w) {
  const list = (w.wasm && w.wasm.files) || [];
  if (!list.length) die(`${WEIGHTS} names no wasm files`);
  return list;
}

// Cost of a file in wall seconds. Rest files share the runner with two others; a wasm file owns it.
// The sweep host is charged its own weight minus the sweep plus one slice of it, because the rest
// of the sweep is paid once by the union of the shards' slice runs.
function costOf(file, w, shards) {
  const secs = w.files[file];
  const sweep = w.sweep;
  if (sweep && file === sweep.file) {
    const slice = sweep.seconds / shards;
    return Math.max(0, secs - sweep.seconds) + slice;
  }
  if (wasmFiles(w).includes(file)) return secs;
  return secs / (w.rest_parallelism || DEFAULT_PARALLELISM);
}

// Deterministic longest-processing-time first: same weights and same file list give the same
// assignment every time, so a failure names the same shard on the next run.
function assignment(shards, w) {
  const files = expectedFiles();
  const unknown = files.filter((f) => !(f in w.files));
  const cost = (f) => (unknown.includes(f) ? UNMEASURED_SECONDS : costOf(f, w, shards));
  const bins = Array.from({ length: shards }, () => []);
  const load = new Array(shards).fill(0);
  for (const f of [...files].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : a > b ? 1 : 0))) {
    let best = 0;
    for (let i = 1; i < shards; i++) if (load[i] < load[best] - 1e-9) best = i;
    bins[best].push(f);
    load[best] += cost(f);
  }
  for (const b of bins) b.sort();
  return { bins, load, unknown, cost };
}

function plan(k, shards, w) {
  const { bins, load, unknown } = assignment(shards, w);
  const sweep = w.sweep;
  const mine = bins[k];
  const ownsSweepFile = !!sweep && mine.includes(sweep.file);
  return {
    shard: k,
    of: shards,
    files: mine,
    wasm: mine.filter((f) => wasmFiles(w).includes(f)),
    rest: mine.filter((f) => !wasmFiles(w).includes(f)),
    // A shard that does not own the sweep file still has to run its slice of the sweep, or the
    // union of the slices would have a hole exactly where that shard's slice is.
    sweep: sweep && !ownsSweepFile ? { file: sweep.file, test: sweep.test, slice: `${k}/${shards}` } : null,
    estimated_wall_seconds: Math.round(load[k] + (sweep && !ownsSweepFile ? sweep.seconds / shards : 0)),
    unmeasured: unknown,
  };
}

// Counts from a TAP file. The tap reporter's own summary is the authority: `# tests`, `# pass`,
// `# fail`, `# skipped`. A lane with no summary line did not finish, and that is a failure here
// rather than a zero that reads as a pass.
function tapCounts(path) {
  const text = readFileSync(path, 'utf8');
  const num = (name) => {
    const m = text.match(new RegExp(`^# ${name} (\\d+)$`, 'm'));
    return m ? Number(m[1]) : null;
  };
  const counts = { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped') };
  // The diagnostic travels with the name: a red that says only a name cannot be acted on.
  const failures = failuresWithDetail(text);
  return { counts, failures, complete: counts.tests !== null && counts.fail !== null };
}

function runNodeTest(argv, tapPath, env) {
  mkdirSync(dirname(tapPath), { recursive: true });
  const fd = openSync(tapPath, 'w');
  const started = Date.now();
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...argv], {
    cwd: ROOT,
    stdio: ['ignore', fd, 'inherit'],
    env: { ...process.env, ...env },
    maxBuffer: 1 << 20,
  });
  closeSync(fd);
  const seconds = (Date.now() - started) / 1000;
  const { counts, failures, complete } = tapCounts(tapPath);
  // A lane with no TAP summary did not finish. That is a failure, but not one that may cost the
  // shard its other lanes: it is recorded here and turns the shard red at the end.
  return {
    tap: basename(tapPath),
    seconds: Math.round(seconds),
    tests: counts.tests ?? 0,
    pass: counts.pass ?? 0,
    fail: counts.fail ?? 0,
    skipped: counts.skipped ?? 0,
    failures,
    incomplete: !complete,
    status: r.status,
  };
}

function run(k, shards, w) {
  const p = plan(k, shards, w);
  const out = process.env.RUNNER_TEMP || '/tmp';
  const lanes = [];
  const sweepSeconds = w.sweep ? w.sweep.seconds / shards : 0;

  // Wasm first, alone, one file at a time: these are the suites that starve a 4-core runner when
  // anything else is running beside them.
  for (const f of p.wasm) {
    const env = {};
    // The shard that owns the sweep file runs it whole with its slice set, so this file's other
    // tests run once and its sweep still contributes exactly its own slice.
    if (w.sweep && f === w.sweep.file) env.RUU_SWEEP_SHARD = `${k}/${shards}`;
    lanes.push({ lane: 'wasm', file: f, ...runNodeTest(['--test-concurrency=1', f], join(out, `shard-${k}-wasm-${basename(f, '.test.js')}.tap`), env) });
  }

  // The sweep slice, for every shard that does not own the file.
  if (p.sweep) {
    const r = runNodeTest(
      ['--test-concurrency=1', `--test-name-pattern=${p.sweep.test}`, p.sweep.file],
      join(out, `shard-${k}-sweep.tap`),
      { RUU_SWEEP_SHARD: p.sweep.slice },
    );
    if (!r.tests) die(`the sweep pattern matched no test in ${p.sweep.file}: the test was renamed and this shard's slice is now a hole`);
    lanes.push({ lane: 'sweep', file: p.sweep.file, ...r });
  }

  if (p.rest.length) {
    lanes.push({ lane: 'rest', file: null, ...runNodeTest(p.rest, join(out, `shard-${k}-rest.tap`), {}) });
  }

  const sum = (key) => lanes.reduce((n, l) => n + (l[key] || 0), 0);
  const report = {
    shard: k,
    of: shards,
    estimated_wall_seconds: p.estimated_wall_seconds,
    files: p.files,
    wasm_files: p.wasm,
    sweep_slice: p.sweep ? p.sweep.slice : `${k}/${shards}`,
    sweep_covered_by_owning_run: !p.sweep,
    unmeasured: p.unmeasured,
    lanes: lanes.map((l) => ({ lane: l.lane, file: l.file, tap: l.tap, seconds: l.seconds, tests: l.tests, pass: l.pass, fail: l.fail, skipped: l.skipped, incomplete: !!l.incomplete })),
    tests: sum('tests'),
    pass: sum('pass'),
    fail: sum('fail'),
    skipped: sum('skipped'),
  };
  writeFileSync(join(out, `shard-${k}.json`), JSON.stringify(report, null, 1));

  const rows = [
    `| shard ${k} of ${shards} | tests | pass | fail | skipped | seconds |`,
    '| --- | --- | --- | --- | --- | --- |',
    ...lanes.map((l) => `| ${l.lane}${l.file ? ` (${basename(l.file)})` : ''} | ${l.tests} | ${l.pass} | ${l.fail} | ${l.skipped} | ${l.seconds} |`),
    `| **total** | **${report.tests}** | **${report.pass}** | **${report.fail}** | **${report.skipped}** | |`,
  ];
  console.log(rows.join('\n'));
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [
      `### test shard ${k} of ${shards}`,
      '',
      `${report.files.length} files, estimated ${report.estimated_wall_seconds}s, ${report.tests} tests: ${report.pass} pass, ${report.fail} fail, ${report.skipped} skipped.`,
      '',
      ...rows,
      '',
    ];
    writeFileSync(summary, lines.join('\n'), { flag: 'a' });
  }
  const undiagnosed = [];
  for (const l of lanes) {
    for (const f of l.failures) {
      console.error(`FAILED ${l.lane}: ${f.name}`);
      if (f.detail) console.error(`    ${f.detail}`);
      else undiagnosed.push(`${l.lane}: ${f.name}`);
    }
  }
  if (undiagnosed.length) {
    // A FAILED line with no diagnostic is the failure mode this tool exists to remove: the shard
    // names a test and hides the reason, so the red cannot be read from CI. Refuse it rather than
    // let it print as if it were a report.
    console.error(`test-shard: ${undiagnosed.length} failing test(s) came with no diagnostic in the TAP:`);
    for (const u of undiagnosed) console.error(`  ${u}`);
    process.exit(1);
  }
  const broken = lanes.filter((l) => l.incomplete);
  for (const l of broken) console.error(`test-shard: the ${l.lane} lane wrote no TAP summary, so it did not finish`);
  if (report.fail || broken.length) {
    console.error(`test-shard: shard ${k} of ${shards} is red: ${report.fail} failing test(s), ${broken.length} unfinished lane(s)`);
    process.exit(1);
  }
  if (!report.tests) {
    console.error(`test-shard: shard ${k} ran no tests, which is a hole rather than a pass`);
    process.exit(1);
  }
  if (report.skipped) {
    // Skips are audited by tools/skip-gate.mjs, which runs next and fails the job for any skip
    // whose reason the allowlist does not carry. This line exists so a skip is never silent in
    // the shard's own report.
    console.error(`test-shard: ${report.skipped} skipped test(s); the skip gate decides whether each is allowed`);
  }
}

async function verify(dir, runId, repo) {
  const problems = [];
  // Every report is found by name, whatever directory the artifact uploader put it in, and the
  // shard count is read back from the reports themselves. The count is written in one place only,
  // the matrix: a count kept in a second place is how the next person ends up running half the
  // shards and reading it as the whole battery.
  const found = [];
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^shard-\d+\.json$/.test(e.name)) found.push(p);
    }
  };
  walk(dir);
  if (!found.length) {
    console.error(`test-shard: ${dir} holds no shard report at all, so no shard of the battery ran`);
    process.exit(1);
  }
  const reports = found.map((p) => JSON.parse(readFileSync(p, 'utf8')));
  const totals = new Set(reports.map((r) => r.of));
  if (totals.size > 1) {
    console.error(`test-shard: the uploaded reports disagree about the shard count: ${[...totals].join(', ')}`);
    process.exit(1);
  }
  const shards = [...totals][0];
  const byShard = new Map();
  for (const r of reports) {
    if (byShard.has(r.shard)) problems.push(`shard ${r.shard} uploaded two reports`);
    byShard.set(r.shard, r);
  }
  for (let k = 0; k < shards; k++) if (!byShard.has(k)) problems.push(`shard ${k} of ${shards} reported nothing: its job did not run, or did not upload`);

  const expected = expectedFiles();
  const seen = new Set();
  const sweepSlices = new Set();
  for (const r of reports) {
    if (!r.tests) problems.push(`shard ${r.shard} reports no tests`);
    if (r.fail) problems.push(`shard ${r.shard} reports ${r.fail} failing test(s)`);
    for (const l of r.lanes || []) if (l.incomplete) problems.push(`shard ${r.shard}'s ${l.lane} lane did not finish`);
    for (const f of r.files || []) seen.add(f);
    if (r.sweep_slice) sweepSlices.add(r.sweep_slice);
  }
  for (const f of expected) if (!seen.has(f)) problems.push(`${f} was run by no shard`);
  for (const f of seen) if (!expected.includes(f)) problems.push(`${f} was run but is not in the expected list`);
  for (let k = 0; k < shards; k++) if (!sweepSlices.has(`${k}/${shards}`)) problems.push(`sweep slice ${k}/${shards} was covered by no shard`);

  // The run's own job list is the only place a missing leg shows up: a matrix leg removed from the
  // workflow, or a job skipped by an `if:`, writes no report and fails nothing, so it would leave
  // the gate green with a shard-shaped hole in it.
  if (runId && repo) {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}` },
    });
    if (!res.ok) problems.push(`could not read this run's jobs (HTTP ${res.status}), so the shard jobs are unverified`);
    else {
      const jobs = (await res.json()).jobs || [];
      const mine = jobs.filter((j) => /^test \(node \d+, shard \d+ of \d+\)$/.test(j.name));
      for (let k = 0; k < shards; k++) {
        const job = mine.find((j) => j.name.endsWith(`, shard ${k} of ${shards})`));
        if (!job) problems.push(`this run has no job for shard ${k} of ${shards}`);
        else if (job.conclusion !== 'success') problems.push(`shard ${k} of ${shards} concluded ${job.conclusion}`);
      }
      if (mine.length !== shards) problems.push(`this run has ${mine.length} shard job(s), not ${shards}`);
    }
  } else {
    problems.push('no --run-id/--repo, so the shard jobs were not checked against the run');
  }

  console.log('| shard | files | tests | pass | fail | skipped | est. wall |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const r of [...byShard.values()].sort((a, b) => a.shard - b.shard)) {
    console.log(`| ${r.shard} | ${(r.files || []).length} | ${r.tests} | ${r.pass} | ${r.fail} | ${r.skipped} | ${r.estimated_wall_seconds}s |`);
  }
  const total = reports.reduce((n, r) => n + (r.tests || 0), 0);
  console.log(`\n${reports.length} of ${shards} shards reported, ${seen.size} of ${expected.length} files run, ${total} test results, ${sweepSlices.size} of ${shards} sweep slices covered.`);
  if (problems.length) {
    for (const p of problems) console.error(`test-shard: ${p}`);
    process.exit(1);
  }
  console.log('test-shard: every shard ran, the union is the whole battery, and every sweep slice was covered');
}

// Regenerate the weights by measuring each file on its own. The number written is the file's own
// `# duration_ms`, so nothing here depends on guessing which file a test name came from.
function measure(jobs) {
  const w = loadWeights();
  const files = expectedFiles();
  const results = {};
  const queue = [...files];
  const workers = Array.from({ length: Math.max(1, jobs) }, async () => {
    for (;;) {
      const f = queue.shift();
      if (!f) return;
      const started = Date.now();
      const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', f], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
      const out = String(r.stdout || '');
      const m = out.match(/^# duration_ms ([\d.]+)$/m);
      const secs = m ? Number(m[1]) / 1000 : (Date.now() - started) / 1000;
      results[f] = Math.round(secs * 10) / 10;
      console.log(`${results[f].toFixed(1)}s  ${f}`);
    }
  });
  return Promise.all(workers).then(() => {
    const next = { ...w, files: Object.fromEntries(Object.entries(results).sort(([a], [b]) => (a < b ? -1 : 1))) };
    next.measured_at = new Date().toISOString().slice(0, 10);
    next.method = 'each file run on its own with node --test; the value is the file\'s own # duration_ms';
    writeFileSync(WEIGHTS, JSON.stringify(next, null, 1) + '\n');
    console.log(`\nwrote ${WEIGHTS}: ${Object.keys(results).length} files`);
  });
}

const shards = Number(flag('shards', process.env.RUU_TEST_SHARDS || 0));
if (has('measure')) {
  await measure(Number(flag('jobs', 4)));
} else if (has('expected')) {
  for (const f of expectedFiles()) console.log(f);
} else if (has('plan') || has('run')) {
  if (!(shards > 0)) die('--shard k needs --shards N');
  const k = Number(flag('shard', NaN));
  if (!Number.isInteger(k) || k < 0 || k >= shards) die(`--shard must be 0..${shards - 1}`);
  const w = loadWeights();
  if (has('plan')) {
    const p = plan(k, shards, w);
    for (const f of p.unmeasured) console.error(`test-shard: ${f} is not in ${WEIGHTS}; it is charged ${UNMEASURED_SECONDS}s until measured`);
    console.log(JSON.stringify(p, null, 1));
  } else {
    run(k, shards, w);
  }
} else if (has('verify')) {
  // The shard count is read back from the reports, so nothing here repeats the matrix's count.
  await verify(flag('verify'), flag('run-id'), flag('repo'));
} else {
  console.error('test-shard: give one of --expected, --plan, --run, --verify <dir> or --measure');
  process.exit(2);
}

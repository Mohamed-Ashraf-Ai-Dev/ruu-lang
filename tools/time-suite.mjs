#!/usr/bin/env node
// Time one suite to completion, uncapped, and record the number where the lane planner reads it.
//
//   node tools/time-suite.mjs tests/std_llvm.test.js
//
// Why this exists: tools/test-lane-weights.json traces to ONE run (48270267218, 2026-12-09) that
// FAILED, so a weight is what that run happened to spend on the file - and for a suite that builds
// before it runs, a failed or cached run can record a small fraction of the real cost. Measured on
// 21 Dec: std_llvm is recorded at 12.6 s and does not finish inside 100 s; stdruu_ext is recorded at
// 3.7 s and does not finish inside 105 s; conformance-sweep is recorded at 34 s and does not finish
// inside 50 s. A cap of 3x a wrong weight kills a healthy suite and reports it as hung, which is the
// same defect as a green row whose subject never ran, arriving from the other side.
//
// This script does not gate anything and does not choose a cap. It produces the true number once,
// with the run id and the date beside it, so a cap can be sized from a measurement instead of a guess.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEIGHTS = join(ROOT, 'tools', 'test-lane-weights.json');
const files = process.argv.slice(2).filter((a) => a.endsWith('.test.js'));
if (files.length === 0) {
  console.error('usage: node tools/time-suite.mjs tests/<suite>.test.js [...]');
  process.exit(2);
}

const w = JSON.parse(readFileSync(WEIGHTS, 'utf8'));
w.timed ??= {};
const runId = process.env.GITHUB_RUN_ID ?? null;
const date = new Date().toISOString().slice(0, 10);
let failed = 0;

for (const f of files) {
  const recorded = w.seconds?.[f] ?? null;
  const started = Date.now();
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', f], {
    cwd: ROOT, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const secs = Number(((Date.now() - started) / 1000).toFixed(1));
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  const count = (k) => Number((new RegExp('^# ' + k + ' (\\d+)', 'm').exec(out) ?? [0, -1])[1]);
  const tests = count('tests'), pass = count('pass'), fail = count('fail'), skipped = count('skipped');
  const ratio = recorded && recorded > 0 ? Number((secs / recorded).toFixed(2)) : null;
  console.log(JSON.stringify({ file: f, recorded_seconds: recorded, measured_seconds: secs, ratio,
    tests, pass, fail, skipped, exit: r.status, run_id: runId, date }));
  if (r.status !== 0) failed += 1;
  // The recorded number is only replaced when the suite actually completed: a run that died is not a
  // measurement of how long the suite takes, and writing it would launder a failure into a weight.
  if (r.status === 0 && tests > 0) {
    w.seconds[f] = secs;
    w.timed[f] = { seconds: secs, run_id: runId, date, tests };
  }
}

writeFileSync(WEIGHTS, JSON.stringify(w, null, 1) + '\n');
console.log(`wrote ${files.filter((f) => w.timed?.[f]).length} timing(s) into tools/test-lane-weights.json`);
process.exit(failed === 0 ? 0 : 1);

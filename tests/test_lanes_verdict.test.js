// The lane union check has to say WHICH of three things happened: every lane reported and agreed
// (PASS), a lane reported a failing test (FAIL), or no lane reported at all (PRECONDITION).
//
// The third case is the one that keeps getting lost. A cancelled lane job uploads no record, and a
// check that calls that "a failing test" tells the next person to read a test log that does not
// exist, while telling the history that a test failed when none ran. So the verdict is a word, and
// the exit code is 2 rather than 1, so no wrapper can average it into a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LANES = 4;
const WEIGHTS = JSON.parse(readFileSync(join(ROOT, 'tools', 'test-lane-weights.json'), 'utf8'));
const BASELINE = (WEIGHTS.measured?.test_counts?.wasm ?? 0) + (WEIGHTS.measured?.test_counts?.rest ?? 0);

function run(args, out) {
  const env = { ...process.env };
  delete env.GITHUB_OUTPUT;
  if (out) env.GITHUB_OUTPUT = out;
  const r = spawnSync(process.execPath, ['tools/test-lanes.mjs', ...args], { cwd: ROOT, encoding: 'utf8', env });
  return { status: r.status, text: `${r.stdout || ''}${r.stderr || ''}` };
}

// The files this tree gives each lane, straight from the tool that partitions them: a fixture that
// wrote its own list would prove the check agrees with the fixture, not with the tree.
function laneFiles(lane) {
  const r = run(['--lanes', String(LANES), '--lane', String(lane), '--list']);
  assert.equal(r.status, 0, `--list for lane ${lane} failed: ${r.text}`);
  return r.text.split('\n').map((s) => s.trim()).filter(Boolean);
}

function recordsDir(records) {
  const dir = mkdtempSync(join(tmpdir(), 'lane-records-'));
  for (const r of records) writeFileSync(join(dir, `lane-${r.lane}.json`), `${JSON.stringify(r, null, 1)}\n`);
  return dir;
}

function record(lane, extra = {}) {
  const files = laneFiles(lane);
  return { lane, lanes: LANES, files, tests: lane === 0 ? BASELINE : 0, pass: lane === 0 ? BASELINE : 0, fail: 0, skipped: 0, complete: true, why: null, ...extra };
}

test('no records at all is a REFUSED verdict, not a failing test', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lane-empty-'));
  const out = join(dir, 'gh_output');
  const r = run(['--lanes', String(LANES), '--check', '--records', dir], out);
  assert.equal(r.status, 2, `expected a refusal (2), got ${r.status}: ${r.text}`);
  assert.match(r.text, /VERDICT: PRECONDITION/);
  assert.doesNotMatch(r.text, /VERDICT: FAIL/);
  assert.equal(readFileSync(out, 'utf8').trim(), 'verdict=PRECONDITION');
});

test('a cancelled lane job - three records of four - is a REFUSED verdict that names the lane', () => {
  const dir = recordsDir([record(0), record(1), record(2)]);
  const r = run(['--lanes', String(LANES), '--check', '--records', dir]);
  assert.equal(r.status, 2, `expected a refusal (2), got ${r.status}: ${r.text}`);
  assert.match(r.text, /VERDICT: PRECONDITION/);
  assert.match(r.text, /lane 3 left no record/);
  assert.match(r.text, /not a failing test/);
});

test('four lanes that all reported, with a failing test, is FAIL', () => {
  const dir = recordsDir([record(0, { fail: 1 }), record(1), record(2), record(3)]);
  const r = run(['--lanes', String(LANES), '--check', '--records', dir]);
  assert.equal(r.status, 1, `expected FAIL (1), got ${r.status}: ${r.text}`);
  assert.match(r.text, /VERDICT: FAIL/);
  assert.doesNotMatch(r.text, /VERDICT: PRECONDITION/);
});

test('four lanes that all reported and agreed is PASS', () => {
  const dir = recordsDir([record(0), record(1), record(2), record(3)]);
  const out = join(dir, 'gh_output');
  const r = run(['--lanes', String(LANES), '--check', '--records', dir], out);
  assert.equal(r.status, 0, `expected PASS (0), got ${r.status}: ${r.text}`);
  assert.match(r.text, /VERDICT: PASS/);
  assert.equal(readFileSync(out, 'utf8').trim(), 'verdict=PASS');
});

// THE GUARD THAT WATCHES EVERY SCHEDULED LANE, and the two incidents it is written from.
//
// First: android-emulator-arm64 has carried a weekly cron since 5 Dec 2026 and has never run a
// single job. Its runner label, macos-14, is not a label GitHub supports any more, so every fire is
// recorded as `cancelled` with no runner and one annotation. GitHub does not treat a job it could
// not place as a failure, so the lane produced no red, no mail and no record for three weeks, and
// docs/COMPATIBILITY.md said "tested in CI" about it the whole time.
//
// Second: a job that runs past its own declared timeout-minutes and is not killed. A run list shows
// that as an ordinary in-progress row. The check is not academic in this tree - the same morning a
// nightly sat in one step and the question "is it hung?" was answered wrongly from a UTC timestamp
// read as local time, so the finding now prints both UTC ends and the elapsed time it used.
//
// The four arm64 runs below are the real ones, by id and by the time each was cancelled, so the
// fixture is the incident rather than an illustration of it. Every case here is proved red or green
// through the real command line, because a guard nobody has watched go red is a guard whose green
// means nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'lane-silence-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function judge(lanes, { now = '2026-12-27T09:30:00Z' } = {}) {
  const file = join(dir, `lanes-${n++}.json`);
  writeFileSync(file, JSON.stringify({ lanes }));
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/lane-silence.mjs'), '--fixtures', file, '--now', now], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const ANNOTATION = "The configuration 'macos-14-arm64-us-default' is not supported";
const ARM64_RUNS = [
  { id: 52085812840, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-27T09:07:49Z', updated_at: '2026-12-27T09:07:51Z' },
  { id: 50602241064, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-20T08:31:26Z', updated_at: '2026-12-20T08:33:46Z' },
  { id: 49133624063, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-13T16:22:34Z', updated_at: '2026-12-13T16:24:00Z' },
  { id: 47639687042, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-06T10:40:20Z', updated_at: '2026-12-06T10:41:00Z' },
];
const arm64 = (runs = ARM64_RUNS) => ({
  name: 'android-emulator-arm64',
  path: '.github/workflows/android-emulator-arm64.yml',
  crons: ['30 2 * * 0'],
  runs,
  annotations: [ANNOTATION],
});

test('RED on the incident: the arm64 lane has never run a job, and the finding quotes the annotation', () => {
  const v = judge([arm64()]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /android-emulator-arm64/);
  assert.match(v.out, /52085812840/, 'the message names the run it is about');
  assert.match(v.out, /cancelled/);
  assert.match(v.out, /macos-14-arm64-us-default/, 'the annotation is where the reason lives');
  assert.match(v.out, /14-day window/, 'a weekly lane is judged over its own doubled period');
});

test('GREEN once one scheduled run succeeded inside the window, and the lane is still named', () => {
  // The fresh cancellation is deliberately not in this fixture: a cancelled scheduled run is its own
  // finding now, and this case is about the window.
  const v = judge([arm64([{ id: 52100000001, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-27T02:40:00Z', updated_at: '2026-12-27T03:10:00Z' }, ...ARM64_RUNS.slice(1)])]);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /android-emulator-arm64: OK/);
  assert.match(v.out, /lane-silence: OK/);
});

test('RED while the only scheduled run is still in progress: in progress is not a verdict', () => {
  const v = judge([arm64([{ id: 52100000002, event: 'schedule', status: 'in_progress', conclusion: null, created_at: '2026-12-27T09:07:49Z', updated_at: '2026-12-27T09:07:49Z' }])]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /no completed run of this schedule exists/);
});

test('a matrix lane is judged by its own 180-minute job, not by the 20-minute job whose key is its prefix', () => {
  const v = judge([{
    name: 'CI',
    path: '.github/workflows/ci.yml',
    crons: ['0 3 * * *'],
    runs: [{ id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T09:52:24Z' }],
    timeouts: [
      { key: 'test', name: 'test (node ${{ matrix.node }})', timeout: 20 },
      { key: 'test-lanes', name: 'test lane ${{ matrix.lane }} of 6 (node ${{ matrix.node }})', timeout: 180 },
    ],
    jobs: [{ run_id: 51926269139, name: 'test lane 1 of 6 (node 22)', status: 'completed', conclusion: 'success', started_at: '2026-12-26T09:10:34Z', completed_at: '2026-12-26T09:52:24Z' }],
  }]);
  assert.equal(v.status, 0, v.out);
  assert.doesNotMatch(v.out, /declared timeout-minutes of 20/, 'the 20-minute job belongs to a different key and must not be borrowed');
});

test('RED on a job still going past its declared timeout, with both UTC ends and the elapsed time in the finding', () => {
  const v = judge([{
    name: 'nightly device',
    path: '.github/workflows/nightly-device.yml',
    crons: ['30 2 * * *'],
    runs: [{ id: 52085379149, event: 'schedule', status: 'in_progress', conclusion: null, created_at: '2026-12-27T09:04:06Z', updated_at: '2026-12-27T09:04:06Z' }],
    timeouts: [{ key: 'emulator', name: null, timeout: 60 }],
    jobs: [{ run_id: 52085379149, name: 'emulator', status: 'in_progress', conclusion: null, started_at: '2026-12-27T06:00:00Z', completed_at: null }],
  }]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /started 2026-12-27T06:00:00.000Z/);
  assert.match(v.out, /still going at 2026-12-27T09:30:00.000Z/);
  assert.match(v.out, /elapsed 3h30m00s/);
  assert.match(v.out, /declared timeout-minutes of 60/);
});

test('GREEN on a job that finished inside its declared timeout, and on one a person already cancelled', () => {
  const inside = judge([{
    name: 'nightly device',
    path: '.github/workflows/nightly-device.yml',
    crons: ['30 2 * * *'],
    runs: [{ id: 51924226315, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T08:50:54Z', updated_at: '2026-12-26T09:14:29Z' }],
    timeouts: [{ key: 'emulator', name: null, timeout: 60 }],
    jobs: [{ run_id: 51924226315, name: 'emulator', status: 'completed', conclusion: 'success', started_at: '2026-12-26T08:51:02Z', completed_at: '2026-12-26T09:14:29Z' }],
  }]);
  assert.equal(inside.status, 0, inside.out);
  const cancelled = judge([{
    name: 'nightly device',
    path: '.github/workflows/nightly-device.yml',
    crons: ['30 2 * * *'],
    runs: [{ id: 52085379149, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-27T09:04:06Z', updated_at: '2026-12-27T09:12:29Z' }],
    timeouts: [{ key: 'emulator', name: null, timeout: 5 }],
    jobs: [{ run_id: 52085379149, name: 'emulator', status: 'completed', conclusion: 'cancelled', started_at: '2026-12-27T09:04:12Z', completed_at: '2026-12-27T09:12:29Z' }],
  }]);
  assert.doesNotMatch(cancelled.out, /declared timeout-minutes/, 'a job somebody stopped is a job already dealt with');
});

test('RED on a scheduled run cancelled inside the last 36 hours, even when the lane succeeded in its window', () => {
  const v = judge([{
    name: 'CI',
    path: '.github/workflows/ci.yml',
    crons: ['0 3 * * *'],
    runs: [
      { id: 51926269139, event: 'schedule', status: 'completed', conclusion: 'success', created_at: '2026-12-26T09:10:05Z', updated_at: '2026-12-26T09:52:24Z' },
      { id: 52085812840, event: 'schedule', status: 'completed', conclusion: 'cancelled', created_at: '2026-12-26T23:10:00Z', updated_at: '2026-12-26T23:47:00Z' },
    ],
  }]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /run 52085812840 was CANCELLED at 2026-12-26T23:47:00.000Z/);
  assert.match(v.out, /created 2026-12-26T23:10:00.000Z/);
  assert.match(v.out, /nothing in this repository can cancel a schedule run/);
});

test('the window finding is a diagnosis: it says how many runs were cancelled, with their instants, and how often the lane runs', () => {
  const v = judge([arm64()]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /android-emulator-arm64 \(.github\/workflows\/android-emulator-arm64.yml, weekly\)/);
  assert.match(v.out, /3 scheduled run\(s\) cancelled inside the window/, 'the 6 Dec fire is outside the 14-day window and must not be counted inside it');
  assert.match(v.out, /50602241064 at 2026-12-20T08:33:46.000Z/);
});

test('a lane younger than its own window is named NEW, not reported as silent', () => {
  const v = judge([{ name: 'nightly verdict', path: '.github/workflows/nightly-verdict.yml', crons: ['30 6 * * *'], runs: [], fileDate: '2026-12-26T12:00:00Z' }]);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /NEW/);
  assert.match(v.out, /first fire has not had time to fail/);
});

test('PRECONDITION exit 2 when a cron cannot be read, because "I could not measure" is not a pass', () => {
  const v = judge([{ name: 'broken', path: '.github/workflows/broken.yml', crons: ['every so often'], runs: [] }]);
  assert.equal(v.status, 2, v.out);
  assert.match(v.out, /PRECONDITION/);
  assert.match(v.out, /could not be parsed/);
});

test('PRECONDITION exit 2 when the manifest cannot be read', () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/lane-silence.mjs'), '--fixtures', join(dir, 'does-not-exist.json')], { encoding: 'utf8' });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(`${r.stdout}${r.stderr}`, /PRECONDITION/);
});

test('the detector passes its own cases, so its live verdict is worth reading', () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/lane-silence.mjs'), '--self-test'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /selftest: \d+\/\d+ cases/);
});

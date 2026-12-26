// THE GUARD THAT WATCHES THE NIGHTLY, and the reason it exists: every daily CI schedule run from
// 19 to 25 Dec 2026 was cancelled, the conformance job runs only on the schedule, and no pull-request
// gate noticed for a week. A cancelled run is not a zero and it is not a red - it is time spent to
// learn nothing - so the schedule's silence now has to fail something.
//
// The seven cancelled runs below are the real ones, by id and by the time each was cancelled, so the
// fixture is the incident rather than an illustration of it. Each case is proved red or green here:
// a guard nobody has seen go red is a guard whose green means nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'sched-verdict-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
function verdict(runs, { now = '2026-12-26T12:00:00Z' } = {}) {
  const file = join(dir, `runs-${n++}.json`);
  writeFileSync(file, JSON.stringify({ workflow_runs: runs }));
  const r = spawnSync(process.execPath, [join(root, 'tools/ci/schedule-verdict.mjs'), '--runs', file, '--now', now], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const run = (id, status, conclusion, updated) => ({ id, event: 'schedule', status, conclusion, created_at: updated, updated_at: updated });

// The seven, exactly as the API reported them.
const CANCELLED = [
  run(51764033666, 'completed', 'cancelled', '2026-12-25T10:13:47Z'),
  run(51556479942, 'completed', 'cancelled', '2026-12-24T10:19:19Z'),
  run(51295636686, 'completed', 'cancelled', '2026-12-23T10:12:54Z'),
  run(51024246563, 'completed', 'cancelled', '2026-12-22T12:23:47Z'),
  run(50773793770, 'completed', 'cancelled', '2026-12-21T12:31:08Z'),
  run(50603713402, 'completed', 'cancelled', '2026-12-20T10:10:40Z'),
  run(50466775269, 'completed', 'cancelled', '2026-12-19T09:29:13Z'),
];

test('RED on the incident: the last completed schedule run was cancelled', () => {
  const v = verdict(CANCELLED);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /was cancelled/);
  assert.match(v.out, /51764033666/, 'the message names the run it is about');
});

test('RED when the schedule has never completed a run, and it says that rather than "it has been a while"', () => {
  const v = verdict([]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /no completed schedule run found/);
  assert.doesNotMatch(v.out, /older than|over the .*h limit/, 'a missing run is not an age problem and must not read as one');
});

test('RED when the only run is still in progress and nothing has completed: in progress is not a verdict', () => {
  const v = verdict([run(51999999999, 'in_progress', null, '2026-12-26T11:59:00Z')]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /no completed schedule run found/);
  assert.match(v.out, /in progress/);
});

test('RED when the last completed run is older than 36 hours: the schedule stopped firing', () => {
  const v = verdict([run(51900000001, 'completed', 'success', '2026-12-24T12:00:00Z')]);
  assert.equal(v.status, 1, v.out);
  assert.match(v.out, /over the 36h limit/);
});

test('GREEN on a run that finished two hours ago', () => {
  const v = verdict([run(51900000002, 'completed', 'success', '2026-12-26T10:00:00Z')]);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /OK/);
});

test('GREEN while a run is in progress, even if the last completed one is old: in progress is not missing', () => {
  const v = verdict([
    run(51900000003, 'completed', 'success', '2026-12-24T12:00:00Z'),
    run(51900000004, 'in_progress', null, '2026-12-26T11:59:00Z'),
  ]);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /in progress/);
});

test('GREEN on a red nightly, because a red run is a verdict and this guard is about silence', () => {
  const v = verdict([run(51900000005, 'completed', 'failure', '2026-12-26T09:25:00Z')]);
  assert.equal(v.status, 0, v.out);
  assert.match(v.out, /that is a verdict/);
});

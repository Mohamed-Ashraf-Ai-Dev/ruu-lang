// A WEIGHT IS A MEASUREMENT, AND A MEASUREMENT HAS A RUN.
//
// tools/test-lane-weights.json decides two things: the cap a suite-walk lane gives a file, and how
// the lane partition is balanced. So a wrong number there does not look like a wrong number - it
// looks like a slow test, or a killed one, or a lane that is mysteriously long.
//
// That has already happened. tests/std_llvm.test.js carried 12.6 s from 9 December while the file
// measured 280 s on the same runner class: a factor of 22, hidden behind a 300 s cap for five days,
// and it read as a broken test rather than as a stale weight. And the file SKIPS its cases when zig
// is missing (its own header says so), so a run that did not have zig could have recorded a fast
// number for a file that did no work.
//
// The rule this test can hold without a network: EVERY NUMBER NAMES THE RUN IT CAME FROM, and a
// re-measurement names its run, its job and why. A number with no run behind it is a number nobody
// can check, which is how both of the above survived. The rest of the rule - a weight may only be
// recorded from a run in which the file actually COMPLETED, never from a skipped or killed one - is
// stated in the table's own header, because verifying it needs the run's log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const table = JSON.parse(readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8'));

test('every recorded weight names the run it came from', () => {
  const seconds = table.seconds ?? {};
  const files = Object.keys(seconds);
  assert.ok(files.length > 0, 'the weights table records no file at all, so this test is checking nothing');
  const tableRun = table.measured && table.measured.run_id;
  assert.ok(tableRun, 'the table records no measured.run_id, so none of its numbers names a run');
  for (const f of files) {
    const override = table.measured?.overrides?.[f];
    const named = override ? override.run_id : tableRun;
    assert.ok(named, `${f} records ${seconds[f]}s with no run behind it: a weight with no run cannot be checked, and an unchecked weight is what a stale cap is made of`);
  }
});

test('a re-measurement names its run, its job, and why it replaced the table number', () => {
  const overrides = table.measured?.overrides ?? {};
  for (const [f, o] of Object.entries(overrides)) {
    assert.ok(o.run_id, `${f}: an override with no run_id is a number nobody can open`);
    assert.ok(o.job_id, `${f}: an override with no job_id names a run but not the job inside it, which is where the seconds are`);
    assert.ok(typeof o.why === 'string' && o.why.length > 40, `${f}: an override must say why it replaced the table's number, in words a reader can check`);
    assert.equal(typeof o.seconds, 'number', `${f}: an override must carry the seconds it is replacing the table's with`);
  }
});

test('the table states the rule a future weight has to follow', () => {
  // The rule lives in the file itself, not only in this test, because the person who records the next
  // weight reads the file and not the tests.
  const text = readFileSync(join(root, 'tools', 'test-lane-weights.json'), 'utf8');
  assert.match(text, /COMPLETED/, 'the weights file does not state that a weight may only be recorded from a run in which the file COMPLETED - a skipped file and a fast file are indistinguishable in a number');
});

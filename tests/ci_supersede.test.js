// ONLY A PULL REQUEST SUPERSEDES ITSELF. A PUSH RUN IS THE CERTIFICATE AND IS NOT CANCELLED BY ANY
// MEANS - not by this concurrency group, not by a second one further down the file, and not by a
// step that asks the API to cancel it.
//
// Measured 29 December 2026, 11:28:52Z: the landing of 2b926aaf0 pushed while the push run for
// 87963937f (52494093104) was mid-flight. That run was cancelled with eight jobs green and the six
// lanes still running, so the landing it belonged to has no certificate of its own and never will -
// the tree is certified, the landing is not. Cancelling a push run does not save a run, it deletes
// the only evidence anyone can point at for what main was.
//
// This file used to assert the opposite, and the measurement behind that direction is still true:
// eight landings in thirty minutes left run 52418848117 at 3835d258 - a tree superseded twice -
// running fifty-two minutes and holding `ci-push-refs/heads/main`, while the certification of
// 141b323f could not register a single job. Both directions cost something. Queueing behind an
// older tree costs time and the older run still finishes; cancelling costs the record. The record is
// the thing this repository is asked for, so a push queues.
//
// A pull request is different: its earlier run measured a head that no longer exists, so a new push
// to the same PR cancels it. That half is still asserted here, because "cancel nothing" is not the
// rule either and a workflow that turned cancellation off everywhere must not pass this file.
//
// WHY THE ASSERTIONS ARE ABOUT THE WHOLE FILE AND NOT THE ONE BLOCK. A test that reads only the
// workflow-level `concurrency:` block passes if somebody adds a job-level `cancel-in-progress: true`
// or a `gh run cancel` step, and the push run dies anyway. So every `cancel-in-progress:` in the
// file is checked wherever it sits, and the file is checked for a cancellation command. The other
// workflows that cancel in progress (android-emulator-arm64, android-perf, suite-walk,
// wasm-crash-bisect) run on dispatch or schedule only and never on push, so they cannot cancel a
// push run; if one of them gains a push trigger it needs this rule before it gets one.
//
// THE NO-VERDICT REPORTER. When the first direction was tried by hand, cancelling a run did not free
// its group, because its `no verdict is not a failure` job was created AFTER the cancel and sat
// queued for eight minutes waiting for a runner. A queued job keeps a run alive, and a live run
// keeps its concurrency group. The reporter meant to catch a silent death was the thing keeping a
// dead run standing, so it is skipped when the run was cancelled on purpose.
//
// Every assertion carries its own control: the same check runs against a copy of the workflow with
// the behaviour removed, and has to fail there. A test that passes on a workflow it never read is
// the defect it is meant to catch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');
const yml = readFileSync(CI, 'utf8');

// The block from `concurrency:` to the first line that is not indented under it.
function concurrencyBlock(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^concurrency:\s*$/.test(l));
  if (start === -1) throw new Error('ci.yml has no concurrency block');
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== '') break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

// The no-verdict job, from its key to the next line at the same indentation.
function jobBlock(text, key) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${key}:`);
  if (start === -1) throw new Error(`ci.yml has no ${key} job`);
  const out = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  \S/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

const cancelLine = (text) => {
  const m = concurrencyBlock(text).match(/cancel-in-progress:\s*(.+)$/m);
  if (!m) throw new Error('concurrency block has no cancel-in-progress');
  return m[1].trim();
};

// Every cancel-in-progress in the file, at any indentation, with the line it sits on.
function everyCancel(text) {
  return text.split('\n')
    .map((line, i) => ({ line: i + 1, text: line }))
    .filter(({ text: l }) => /^\s*cancel-in-progress:\s*\S/.test(l))
    .map(({ line, text: l }) => ({ line, value: l.replace(/^\s*cancel-in-progress:\s*/, '').trim() }));
}

// A value is the rule only when it names pull_request and nothing wider. `true`, or a condition that
// also matches push, cancels a push run and is the defect.
const isPullRequestOnly = (value) => /pull_request/.test(value)
  && !/github\.event_name\s*==\s*'push'/.test(value)
  && !/^\$\{\{\s*true\s*\}\}$/.test(value);
const cancelsPush = (text) => {
  const value = cancelLine(text);
  return /^\$\{\{\s*true\s*\}\}$/.test(value) || /github\.event_name\s*==\s*'push'/.test(value);
};
const cancelsOnlyPullRequests = (text) => isPullRequestOnly(cancelLine(text));

// Cancellation by command, which no concurrency setting can be blamed for.
const CANCEL_COMMANDS = [
  /\bgh\s+run\s+cancel\b/,
  /\/actions\/runs\/[^\s'"`]*\/cancel/,
  /\bcancelWorkflowRun\b/,
  /\bcancel_workflow\b/,
  /\bactions\/cancel\b/,
];
const cancelCommand = (text) => CANCEL_COMMANDS.map((re) => text.match(re)).find(Boolean);

const keepsEventInGroup = (text) => /group:.*github\.event_name/.test(concurrencyBlock(text));
// THE REPORTER IS A STEP IN THE GATE JOB NOW, NOT A JOB OF ITS OWN. A job needs a runner, and while
// it waited for one the run read `queued` and could not conclude - so the reporter that exists to
// catch a silent death was itself the reason no verdict arrived. These helpers find the step inside
// the `test` job that runs the reporter, wherever it sits in that job's step list.
function reporterStep(text) {
  const block = jobBlock(text, 'test').split('\n');
  const at = block.findIndex((l) => l.includes('tools/ci/no-verdict.mjs'));
  if (at === -1) throw new Error('the test job has no step that runs tools/ci/no-verdict.mjs');
  let start = at;
  while (start > 0 && !/^\s+- name:/.test(block[start])) start--;
  const indent = block[start].match(/^\s*/)[0].length;
  const out = [block[start]];
  for (let i = start + 1; i < block.length; i++) {
    const ind = block[i].match(/^\s*/)[0].length;
    if (block[i].trim() !== '' && ind <= indent) break;
    out.push(block[i]);
  }
  return out.join('\n');
}
const guardSkipsCancelled = (text) => {
  try {
    const step = reporterStep(text);
    return /if:.*!cancelled\(\)/.test(step) && /if:.*always\(\)/.test(step);
  } catch {
    return false;
  }
};
// A separate job named `no-verdict` is the defect: it queues for a runner and holds the run open.
const reporterIsItsOwnJob = (text) => /^  no-verdict:\s*$/m.test(text);

test('a push run is not cancelled by a later push, and a pull request still supersedes its own earlier run', () => {
  assert.ok(!cancelsPush(yml), `cancel-in-progress is ${cancelLine(yml)}, which cancels a push run - the certificate`);
  assert.ok(cancelsOnlyPullRequests(yml), `cancel-in-progress is ${cancelLine(yml)}, which does not cancel a superseded pull request run`);
});

test('no cancel-in-progress anywhere in ci.yml cancels a push run, at any level', () => {
  const all = everyCancel(yml);
  assert.ok(all.length > 0, 'ci.yml has no cancel-in-progress at all, so this test read nothing');
  for (const { line, value } of all) {
    assert.ok(isPullRequestOnly(value),
      `ci.yml:${line} cancels in progress with ${value}, which is not pull_request only - a push run is the certificate`);
  }
});

test('no step in ci.yml cancels a run through the API', () => {
  const hit = cancelCommand(yml);
  assert.equal(hit, undefined, `ci.yml contains a cancellation command (${hit && hit[0]}) - a push run must not be cancellable by a step either`);
});

test('the event name stays in the group, so a dispatch is not killed by a push', () => {
  assert.ok(keepsEventInGroup(yml), 'the concurrency group must keep github.event_name in it');
});

test('the no-verdict reporter runs after a killed lane and not for a cancelled run', () => {
  const step = reporterStep(yml);
  assert.ok(/if:.*always\(\)/.test(step), 'it must outlive a lane that was killed');
  assert.ok(/if:.*!cancelled\(\)/.test(step), 'it must not run for a run that was cancelled on purpose');
});

test('the reporter is a step in the gate job, not a job that can hold the run queued', () => {
  assert.equal(reporterIsItsOwnJob(yml), false,
    'a `no-verdict:` job of its own needs a runner, and while it waits the run cannot conclude - that is how the queue stopped on 30 Dec');
  const step = reporterStep(yml);
  assert.ok(/node tools\/ci\/no-verdict\.mjs/.test(step), 'the step must still run the reporter');
});

test('the controls fail: a workflow with a separate reporter job does not pass', () => {
  const mutated = yml.replace(/\n  test:\n/, '\n  no-verdict:\n    runs-on: ubuntu-latest\n    if: always() && !cancelled()\n    steps:\n      - run: node tools/ci/no-verdict.mjs\n\n  test:\n');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(reporterIsItsOwnJob(mutated), true);
});

test('the controls fail: a reporter step that can hold a cancelled run does not pass', () => {
  const mutated = yml.replace(/if: always\(\) && !cancelled\(\)\n(\s+env:\n\s+GH_TOKEN: \$\{\{ github\.token \}\})/, 'if: always()\n$1');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(guardSkipsCancelled(mutated), false);
});

// THE CONTROLS. Each mutation removes exactly the behaviour the matching test above asserts, in the
// direction that would have passed the old file.
test('the controls fail: a workflow that cancels a push run does not pass the first test', () => {
  const mutated = yml.replace(
    /cancel-in-progress:.*$/m,
    "cancel-in-progress: ${{ github.event_name == 'pull_request' || github.event_name == 'push' }}",
  );
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(cancelsPush(mutated), true);
});

test('the controls fail: a workflow that cancels nothing does not pass the first test', () => {
  const mutated = yml.replace(/cancel-in-progress:.*$/m, 'cancel-in-progress: false');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(cancelsOnlyPullRequests(mutated), false);
});

test('the controls fail: a second cancel-in-progress further down the file is caught', () => {
  // The exact evasion the old file missed: the workflow-level block is right, and a job below it
  // cancels its own group on every event.
  const mutated = yml.replace(/\n(env:\n)/, '\n  cancel-in-progress: true\n$1');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  const all = everyCancel(mutated);
  assert.equal(all.length, 2, 'the control did not add a second cancel-in-progress');
  assert.ok(all.some(({ value }) => !isPullRequestOnly(value)),
    'a cancel-in-progress: true further down the file must not pass the by-any-means test');
});

test('the controls fail: a gh run cancel step is caught', () => {
  const mutated = yml.replace(/\n(env:\n)/, '\n# gh run cancel $GITHUB_RUN_ID\n$1');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.notEqual(cancelCommand(mutated), undefined, 'a cancellation command in the file must be caught');
});

test('the controls fail: a reporter without !cancelled() does not pass the fifth test', () => {
  const mutated = yml.replace('if: always() && !cancelled()', 'if: always()');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(guardSkipsCancelled(mutated), false);
});

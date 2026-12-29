// A PUSH RUN SUPERSEDES THE PREVIOUS PUSH ON THE SAME REF, AND THE REPORTER DOES NOT OUTLIVE A
// CANCELLED RUN.
//
// Measured 29 December 2026: eight landings in thirty minutes left CI run 52418848117 at 3835d258 -
// a tree superseded twice, no longer main - still running fifty-two minutes later and holding the
// `ci-push-refs/heads/main` concurrency group, while the certification of 141b323f could not
// register a single job. `cancel-in-progress` was true only for pull_request, so every push on main
// queued behind the last one instead of replacing it.
//
// The second half is the one that bit when the first half was tried by hand: cancelling that run did
// not free the group, because its `no verdict is not a failure` job was created AFTER the cancel and
// sat queued for eight minutes waiting for a runner. A queued job keeps a run alive, and a live run
// keeps its concurrency group. The reporter meant to catch a silent death was the thing keeping a
// dead run standing, so it is skipped when the run was cancelled on purpose.
//
// Both halves carry their own control: the same check runs against a copy of the workflow with the
// behaviour removed, and has to fail there. A test that passes on a workflow it never read is the
// defect it is meant to catch.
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

const supersedesPush = (text) => /github\.event_name\s*==\s*'push'/.test(cancelLine(text));
const keepsEventInGroup = (text) => /group:.*github\.event_name/.test(concurrencyBlock(text));
const guardSkipsCancelled = (text) => /if:.*!cancelled\(\)/.test(jobBlock(text, 'no-verdict'))
  && /if:.*always\(\)/.test(jobBlock(text, 'no-verdict'));

test('a push run on a ref supersedes the previous one instead of queueing behind it', () => {
  assert.ok(supersedesPush(yml), `cancel-in-progress is ${cancelLine(yml)}, which does not cancel a push`);
});

test('the event name stays in the group, so a dispatch is not killed by a push', () => {
  assert.ok(keepsEventInGroup(yml), 'the concurrency group must keep github.event_name in it');
});

test('the no-verdict reporter runs after a killed lane and not for a cancelled run', () => {
  const block = jobBlock(yml, 'no-verdict');
  assert.ok(/if:.*always\(\)/.test(block), 'it must outlive a lane that was killed');
  assert.ok(/if:.*!cancelled\(\)/.test(block), 'it must not keep a cancelled run alive holding its concurrency group');
});

// THE CONTROLS. Each mutation removes exactly the behaviour the matching test above asserts.
test('the controls fail: a workflow without the supersede rule does not pass the first test', () => {
  const mutated = yml.replace(
    /cancel-in-progress:.*$/m,
    "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
  );
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(supersedesPush(mutated), false);
});

test('the controls fail: a reporter without !cancelled() does not pass the third test', () => {
  const mutated = yml.replace('if: always() && !cancelled()', 'if: always()');
  assert.notEqual(mutated, yml, 'the control did not change the file');
  assert.equal(guardSkipsCancelled(mutated), false);
});

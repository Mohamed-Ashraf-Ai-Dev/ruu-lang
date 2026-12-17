// The verdict job's `needs:` list is the only thing that makes a lane's result part of the verdict.
//
// On 13 December 2026 the std differential ran on pull_request for the first time and was red on
// three slices, because the js backend could not lower sdl3::. That was found by a dispatch run
// after the hole had been open for a day: the job had been gated to dispatch, the nightly and a tag,
// and the verdict job did not depend on it either, so no pull_request run executed it and nothing
// read it. #188 removed the gate and added the job to `needs`.
//
// Removing a job from `needs` is the quiet way to lose a lane again: the job still runs, still goes
// red, and the gate job reports success without reading it. Deleting the job outright breaks the
// workflow (the needs reference would be invalid), so that path is loud; this one is not. This test
// is the half that catches it, and it carries its own control: the same check is run against a copy
// of the workflow with the entry removed, and it has to fail there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');

// The job ids whose results the verdict must read. A job listed here has to be in the gate's needs.
//
// Every job that runs on a pull_request is here, because that is the event a green gets quoted from:
// a lane that runs, goes red, and is not in `needs` leaves `test (node 22)` green over a red tree.
// std-differential and conformance were both in that hole - conformance for its whole life, since its
// own condition kept it off the PR path entirely.
const MUST_BE_READ = [
  'std-differential',
  'conformance',
  'smoke',
  'bridge',
  'package',
  'android-tests',
  'android-examples',
  'game-bench-apk',
  'docs-suite',
  'arabic-gate',
  'site',
];

// The three lanes this rule was written for, named so the trim is caught by name and not only by
// arithmetic. Each of them was in the same hole in a different way: the std differential ran on every
// pull_request and nothing read it, conformance was gated to dispatch, the schedule and a tag for its
// whole life, and site was gated the same way until #339 removed its condition. A job the verdict
// reads has to run wherever the verdict runs, because a skip is not a success.
const MUST_RUN_ON_PR = ['std-differential', 'conformance', 'site'];

// The lanes above that carry an event gate of their own. Empty is the only correct answer.
function gatedLanes(text) {
  return MUST_RUN_ON_PR.filter((id) => ifOf(text, id) !== null);
}

// The jobs deliberately NOT read by the verdict, each with the reason it is outside. They are the
// ones that need a browser, a device or a bench, or that only make sense on a schedule. This table is
// the decision; the check below is what stops a job moving into the PR path while still listed here.
const EXEMPT = {
  native: 'the llvm backend is already exercised on every PR by the android example builds and the test lanes, so a second slow job would prove what a job we pay for proves',
  fuzz: 'grammar and differential fuzzing is a nightly',
  'device-tests': 'needs an emulator',
  'physics-bench': 'a bench, on the nightly and on demand',
  'leak-gate-nightly': 'the 100k leg of a gate whose fast leg is read here',
};

// The condition on one job, or null when it has none.
function ifOf(text, jobId) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${jobId}:`);
  if (start === -1) throw new Error(`ci.yml has no job named ${jobId}`);
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break;
    const m = /^ {4}if:\s*(.+?)\s*$/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

// A job in EXEMPT must still be off the PR path. A condition that names pull_request is either
// admitting it or excluding it, and both need a human decision, so either one fails here.
function exemptProblems(text) {
  const ids = jobIds(text);
  const out = [];
  for (const [id, reason] of Object.entries(EXEMPT)) {
    if (!ids.includes(id)) { out.push(`${id}: listed as exempt but ci.yml has no such job`); continue; }
    if (!reason || reason.trim().length < 10) out.push(`${id}: exempt with no reason`);
    const cond = ifOf(text, id);
    if (cond === null) { out.push(`${id}: exempt but has no if: condition, so it runs on every event`); continue; }
    if (cond.includes('pull_request')) out.push(`${id}: exempt but its condition names pull_request, so decide whether it is read by the gate`);
    if (!/schedule|workflow_dispatch|refs\/tags|refs\/heads/.test(cond)) out.push(`${id}: exempt but its condition names no event that limits it`);
  }
  return out;
}

// Every job in the file is either read by the verdict or named in EXEMPT. A new job fails this until
// somebody decides which it is, which is the whole point: the two lanes that went unread were added
// without a decision, not with a wrong one.
function undecidedJobs(text) {
  const needs = needsOf(text, 'test') ?? [];
  return jobIds(text).filter((id) => id !== 'test' && !needs.includes(id) && !(id in EXEMPT));
}

// Every job id the workflow declares: two spaces of indent, an identifier, a colon, nothing else.
function jobIds(text) {
  const ids = [];
  let inJobs = false;
  for (const line of text.split('\n')) {
    if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
    if (!inJobs) continue;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) ids.push(m[1]);
  }
  return ids;
}

// The `needs:` list of one job, in either the inline or the block form. Both are in use in this
// file, and a parser that only understood one of them would pass by reading nothing.
function needsOf(text, jobId) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${jobId}:`);
  if (start === -1) throw new Error(`ci.yml has no job named ${jobId}`);
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line)) break; // next job
    const inline = /^ {4}needs:\s*\[(.*)\]\s*$/.exec(line);
    if (inline) return inline[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (/^ {4}needs:\s*$/.test(line)) {
      const out = [];
      for (let j = i + 1; j < lines.length; j++) {
        const item = /^ {6}- (.+?)\s*$/.exec(lines[j]);
        if (!item) break;
        out.push(item[1]);
      }
      return out;
    }
  }
  return null;
}

// The check itself, over a workflow text, so the control can run it on a mutated copy.
function unreadLanes(text) {
  const ids = jobIds(text);
  const needs = needsOf(text, 'test');
  if (needs === null) throw new Error('the verdict job (test) declares no needs list');
  return MUST_BE_READ.filter((id) => ids.includes(id) && !needs.includes(id));
}

test('the verdict job reads every lane this file says it must read', () => {
  const text = readFileSync(CI, 'utf8');
  const ids = jobIds(text);
  const missing = MUST_BE_READ.filter((id) => !ids.includes(id));
  assert.deepEqual(missing, [], `ci.yml no longer declares ${JSON.stringify(missing)}; if it was renamed, rename it here and say why in the commit`);
  assert.deepEqual(unreadLanes(text), [],
    'the verdict job does not read a lane it must read; a lane that runs but is not in needs is a lane whose red cannot fail the gate');
  assert.ok(needsOf(text, 'test').length >= 2, 'the verdict job needs at least two lanes, or this test is reading nothing');
});

test('control: the same check fails when the lane is removed from needs', () => {
  const text = readFileSync(CI, 'utf8');
  const needs = needsOf(text, 'test');
  const mutated = text.replace(
    /^( {4}needs: \[)(.*)(\]\s*)$/m,
    (whole, head, body, tail) => `${head}${body.split(',').map((s) => s.trim()).filter((s) => s && s !== 'std-differential').join(', ')}${tail}`,
  );
  assert.notEqual(mutated, text, 'the mutation changed nothing, so this control proves nothing');
  assert.equal(needsOf(mutated, 'test').includes('std-differential'), false, 'the control did not actually remove the entry');
  // SCOPED TO WHAT A CONTROL CAN PROVE ON ANY TREE. This asserted the list EQUALS
  // ['std-differential'], which is only true on a tree that is already correct - so on the tree this
  // test was written to catch it failed for the tree's own reasons and the control proved nothing.
  // Measured on main e69d1c94 before this change: `not ok 2 - control: the same check fails when the
  // lane is removed from needs`, printing the same ten ids as the test above it. What a control has
  // to show is that the mutation is what puts the id in the list, so that is what it asserts.
  const before = unreadLanes(text), after = unreadLanes(mutated);
  assert.ok(after.includes('std-differential'),
    'the check did not notice the lane being removed from needs, so it cannot catch a future trim');
  assert.ok(after.length >= before.length,
    'removing an entry from needs cannot shorten the list of unread lanes, so the mutation is not what this test thinks it is');
  assert.ok(needs.length > needsOf(mutated, 'test').length, 'the control removed no entry from the needs list');
});

test('the lanes the verdict reads run on every pull_request, with no event gate', () => {
  const text = readFileSync(CI, 'utf8');
  const missing = MUST_RUN_ON_PR.filter((id) => !jobIds(text).includes(id));
  assert.deepEqual(missing, [], `ci.yml no longer declares ${JSON.stringify(missing)}; if it was renamed, rename it here and say why in the commit`);
  assert.deepEqual(gatedLanes(text), [],
    'a lane the verdict reads carries an event gate, so on a pull_request it is skipped and the gate reads a skip where it should read a result');
});

test('control: an event gate put back on a lane the verdict reads is caught', () => {
  const text = readFileSync(CI, 'utf8');
  const mutated = text.replace(/^  conformance:\n/m, "  conformance:\n    if: github.event_name == 'schedule'\n");
  assert.notEqual(mutated, text, 'the mutation changed nothing, so this control proves nothing');
  assert.deepEqual(gatedLanes(mutated), ['conformance'],
    'the check did not notice the event gate, so it cannot catch the condition being put back');
});

test('every job is either read by the verdict or named as exempt, with a reason', () => {
  const text = readFileSync(CI, 'utf8');
  const undecided = undecidedJobs(text);
  assert.deepEqual(undecided, [],
    `these jobs are in neither the gate's needs nor the EXEMPT table: ${JSON.stringify(undecided)}. A job that runs on a pull_request and is not read leaves the gate green over its red, and a job that does not run needs a reason recorded here.`);
  const needs = needsOf(text, 'test');
  assert.ok(needs.length >= 10, `the verdict job needs ${needs.length} jobs, fewer than this test was written against: check it is still reading the file`);
  assert.deepEqual(jobIds(text).filter((id) => needs.includes(id) && id in EXEMPT), [], 'a job cannot be both read by the gate and exempt from it');
});

test('control: a job taken out of needs and not added to EXEMPT is caught', () => {
  const text = readFileSync(CI, 'utf8');
  const mutated = text.replace(
    /^( {4}needs: \[)(.*)(\]\s*)$/m,
    (whole, head, body, tail) => `${head}${body.split(',').map((s) => s.trim()).filter((s) => s && s !== 'conformance').join(', ')}${tail}`,
  );
  assert.notEqual(mutated, text, 'the mutation changed nothing, so this control proves nothing');
  assert.deepEqual(undecidedJobs(mutated), ['conformance'],
    'a lane dropped from needs without a decision was not caught, so a future one would not be either');
});

test('every exempt job is still off the pull_request path', () => {
  const text = readFileSync(CI, 'utf8');
  assert.deepEqual(exemptProblems(text), [],
    'an exempt job is no longer what its reason says it is; either read it in the gate or write the new reason');
});

test('control: an exempt job that loses its condition is caught', () => {
  const text = readFileSync(CI, 'utf8');
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === '  fuzz:');
  assert.ok(start > 0, 'ci.yml has no fuzz job');
  let removed = 0;
  for (let i = start + 1; i < lines.length && removed === 0; i++) {
    if (/^ {4}if:/.test(lines[i])) { lines.splice(i, 1); removed = 1; }
    else if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break;
  }
  assert.equal(removed, 1, 'the fuzz job has no if: line to remove, so this control proves nothing');
  const problems = exemptProblems(lines.join('\n'));
  assert.ok(problems.some((p) => p.startsWith('fuzz:')), `removing the condition was not caught: ${JSON.stringify(problems)}`);
});

test('every job in every workflow declares a timeout', () => {
  const dir = join(root, '.github/workflows');
  const missing = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.yml'))) {
    const lines = readFileSync(join(dir, f), 'utf8').split('\n');
    const inJobs = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    if (inJobs === -1) continue;
    let job = null;
    let timed = false;
    const flush = () => { if (job && !timed) missing.push(`${f}:${job}`); };
    for (let i = inJobs + 1; i < lines.length; i++) {
      const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(lines[i]);
      if (m) { flush(); job = m[1]; timed = false; continue; }
      if (job && /^ {4}timeout-minutes:/.test(lines[i])) timed = true;
    }
    flush();
  }
  assert.deepEqual(missing, [],
    `a job with no timeout-minutes runs until GitHub's six-hour default, and a workflow-level concurrency group is held for that whole time: ${JSON.stringify(missing)}`);
});

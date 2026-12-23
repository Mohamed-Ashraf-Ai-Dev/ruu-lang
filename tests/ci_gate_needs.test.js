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
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');

// WHICH JOBS THE VERDICT MUST READ IS DERIVED, NOT LISTED. A job that runs the test runner is a
// lane, and a lane whose result the verdict job does not read is a lane whose red cannot fail the
// gate. The old version of this test named one lane - std-differential - so trimming any other lane
// out of `needs` left it green: a hand-written list standing in for a set the file already contains.
//
// The four jobs below run tests and are deliberately NOT in the verdict job's `needs`: each gates
// as its own required check, and each says so in its own header. An entry here is a claim, so the
// test fails if one of them stops running tests - the same way the skip allowlist fails on an entry
// whose capability has arrived.
const GATES_ON_ITS_OWN = new Map([
  ['smoke', 'the packed tarball smoke test, not a lane over tests/, and it does not depend on the verdict job'],
  ['bridge', 'the JVM bridge harness: its header says a skip in this job is a failure, so it gates on its own'],
  ['android-tests', 'the Android surface job, which the file names "(push)"'],
  ['arabic-gate', 'the Arabic positioning gate, whose four exit codes make a refusal red rather than a pass'],
]);

// AND THERE IS A THIRD KIND: a lane deliberately off the pull_request path. These jobs run tests and
// are NOT in the verdict job's needs, because they cannot block a landing - none of them is one of the
// nine required contexts - and they were moved off the PR path so a sixth test lane could have a slot.
// An entry here is a claim that has to hold in BOTH directions: the job must not be read by the
// verdict, and its own condition must keep it off a pull request. The test below fails if either
// stops being true, so putting one of them back on the PR path without putting it back in needs is
// still caught - which is the whole point of this file.
// EMPTY, AND THE EMPTINESS IS THE CLAIM. The jobs that used to be excused here - kitfont-device, sdl3
// and physlab - were moved ONTO the path-filtered pull request path and INTO the verdict job's needs
// by the change that added them, so nothing is excused any more: a job that runs on a pull request
// when its own paths change has to be read by the verdict, or its red lands silently. The map stays as
// a map rather than being deleted, so the next job deliberately moved off the path has to come
// through the test below, and the positive half of that test holds the three that left it to the
// claim that replaced the excuse.
const OFF_THE_PULL_REQUEST_PATH = new Map([]);

// A job is off the pull_request path when its own condition names pull_request and cannot be true on
// one. Read from the text rather than trusted from the map above.
// The job's own `if:` condition text, addressed by job id. Returns '' when the job has none.
function conditionOf(text, jobId) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${jobId}:`);
  if (start === -1) throw new Error(`ci.yml has no job named ${jobId}`);
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break;
    const m = /^ {4}if:\s*(.+)$/.exec(lines[i]);
    if (m) return m[1];
  }
  return '';
}

function offThePullRequestPath(text, jobId) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${jobId}:`);
  if (start === -1) return false;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break;
    const m = /^ {4}if:\s*(.+)$/.exec(lines[i]);
    if (!m) continue;
    const c = m[1];
    // It admits a pull request if it tests for that event name, by equality or by prefix.
    if (/event_name\s*==\s*'pull_request'/.test(c)) return false;
    if (/startsWith\(\s*github\.event_name/.test(c)) return false;
    // Otherwise it has to name a trigger that is not a pull request, or it excuses nothing.
    return /workflow_dispatch/.test(c) || /refs\/heads\/main/.test(c) || /refs\/tags\//.test(c);
  }
  return false;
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
// Replace the VERDICT job's needs list, addressed by the job it belongs to rather than by position.
// The control below used to take the first four-space `needs: [` line in the whole file, which is a
// line that moves every time somebody adds a job above the verdict job - and this afternoon somebody
// added three. A control whose subject is positional is a control that stops testing what it says.
function withVerdictNeeds(text, list) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === '  test:');
  if (start === -1) throw new Error('ci.yml has no verdict job named test');
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) break; // next job
    if (/^ {4}needs:\s*\[.*\]\s*$/.test(lines[i])) {
      lines[i] = lines[i].replace(/^( {4}needs: \[)(.*)(\]\s*)$/, `$1${list}$3`);
      return lines.join('\n');
    }
  }
  throw new Error('the verdict job declares no inline needs list');
}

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

// Every job whose steps run the test runner: a lane, whatever it is called.
function lanes(text) {
  const lines = text.split('\n');
  const ids = jobIds(text);
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    const start = lines.findIndex((l) => l === `  ${ids[i]}:`);
    const next = ids.slice(i + 1).map((id) => lines.findIndex((l) => l === `  ${id}:`)).filter((n) => n > start);
    const end = next.length ? Math.min(...next) : lines.length;
    const body = lines.slice(start, end).join('\n');
    if (/tests\/run-tests\.mjs|node --test/.test(body)) out.push(ids[i]);
  }
  return out;
}

// The check itself, over a workflow text, so the controls can run it on a mutated copy.
function unreadLanes(text) {
  const needs = needsOf(text, 'test');
  if (needs === null) throw new Error('the verdict job (test) declares no needs list');
  return lanes(text).filter((id) => id !== 'test'
    && !needs.includes(id)
    && !GATES_ON_ITS_OWN.has(id)
    && !(OFF_THE_PULL_REQUEST_PATH.has(id) && offThePullRequestPath(text, id)));
}

test('the verdict job reads every lane in this file', () => {
  const text = readFileSync(CI, 'utf8');
  const found = unreadLanes(text);
  assert.deepEqual(found, [],
    'the verdict job does not read these lanes, so their red cannot fail the gate: ' + found.join(', '));
  // Say the denominator: a parser that found no lanes would pass this test having checked nothing.
  assert.ok(lanes(text).length >= 5, `only ${lanes(text).length} lanes were found in ci.yml, which cannot be right`);
  assert.ok(needsOf(text, 'test').length >= 2, 'the verdict job needs at least two lanes, or this test is reading nothing');
  // An exclusion that no longer runs tests is an exclusion that outlived its claim.
  const running = new Set(lanes(text));
  for (const [id, why] of GATES_ON_ITS_OWN) {
    assert.ok(running.has(id), `${id} is listed as gating on its own (${why}) and no longer runs tests; delete the entry`);
  }
});

test('control: dropping a lane from needs has to fail it, whichever lane', () => {
  const text = readFileSync(CI, 'utf8');
  for (const lane of ['std-differential', 'test-lanes']) {
    const needs = needsOf(text, 'test');
    const trimmed = needs.filter((id) => id !== lane);
    const mutated = withVerdictNeeds(text, trimmed.join(', '));
    assert.notEqual(mutated, text, `the mutation for ${lane} changed nothing`);
    assert.equal(needsOf(mutated, 'test').includes(lane), false, `the control did not remove ${lane}`);
    assert.ok(unreadLanes(mutated).includes(lane), `removing ${lane} from needs was not noticed, so this check cannot catch a trim`);
  }
});

test('control: a new lane outside needs has to fail it', () => {
  const text = readFileSync(CI, 'utf8');
  const grown = `${text}\n  newlane:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node --test tests/whatever.test.js\n`;
  assert.ok(lanes(grown).includes('newlane'), 'the control did not add a lane');
  assert.deepEqual(unreadLanes(grown), ['newlane'], 'a new lane that nothing reads was not reported');
});

test('control: a job listed as off the pull_request path is only excused while its condition says so', () => {
  const text = readFileSync(CI, 'utf8');
  // THE POSITIVE HALF, so this test is not a loop over an empty map. The three suites that left the
  // excuse map are held to the claim that replaced it: the verdict job reads them, and their own
  // condition is what keeps them off a pull request except when their own paths changed.
  for (const id of ['kitfont-device', 'physlab', 'sdl3']) {
    assert.ok(needsOf(text, 'test').includes(id), `${id} is no longer excused from the verdict job, so the verdict job must read it`);
    const cond = conditionOf(text, id);
    assert.match(cond, /github\.event_name == 'pull_request'/, `${id} no longer names a pull request at all, so this list is stale in the other direction`);
    assert.match(cond, /needs\.changes\.outputs\./, `${id} admits a pull request without a path filter, so it would run on every one`);
  }
  for (const [id, why] of OFF_THE_PULL_REQUEST_PATH) {
    // The claim has two halves and both are checked: it is not read by the verdict, and its own
    // condition is what keeps it off a pull request. If someone deletes that condition the job is
    // back on the PR path with nothing reading it, and the first assertion here is what goes red.
    assert.equal(needsOf(text, 'test').includes(id), false, `${id} is listed as off the PR path (${why}) and is still in the verdict job's needs`);
    assert.ok(offThePullRequestPath(text, id), `${id} is listed as off the PR path (${why}) and its own condition no longer says so, so it is a lane on the pull_request path that nothing reads`);
    assert.ok(lanes(text).includes(id), `${id} is listed as off the PR path (${why}) and no longer runs tests; delete the entry`);
  }
});

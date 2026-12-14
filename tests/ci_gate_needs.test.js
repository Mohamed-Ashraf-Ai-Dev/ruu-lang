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

// The job ids whose results the verdict must read. A job listed here has to be in the gate's needs.
const MUST_BE_READ = ['std-differential'];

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
  assert.deepEqual(unreadLanes(mutated), ['std-differential'],
    'the check did not notice the lane being removed from needs, so it cannot catch a future trim');
  assert.ok(needs.length > needsOf(mutated, 'test').length, 'the control removed no entry from the needs list');
});

// A TRIGGER THAT REACHES NO JOB IS NOT A TRIGGER. On 25 Dec 2026 device-bridge.yml gained a
// pull_request trigger with the bridge's paths, and its one job kept the condition it had carried
// while the workflow was push-only: `github.event_name == 'workflow_dispatch' || merge_group ||
// github.ref == 'refs/heads/main' || tags`. The run fired and every job in it skipped - run
// 51778759406 on #600 is exactly that - so the change looked landed, reported a run, and measured
// nothing. A path filter says "run this when these files change"; if every job in the workflow
// excludes the event, the filter is decoration and the run is a false green.
//
// The property, stated so it can be checked: a workflow whose pull_request trigger is filtered by
// paths must have at least one job that pull_request can actually enter - a job with no `if:`, or
// one whose condition mentions pull_request. ci.yml is not covered by this and should not be: its
// pull_request trigger has no path filter, it runs the whole workflow on every pull request, and
// several of its jobs are deliberately excluded from that event with the reason beside them.
//
// This reads the workflow text rather than a YAML parser, because the suite runs from a tarball and
// from an installed package where no YAML library is present - the same reason tools/wrapper-src-digest
// hashes content instead of asking git. The parse is deliberately narrow: the files this repository
// writes use two-space indentation and single-line conditions, and anything the parser cannot read
// throws instead of passing unread.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wfDir = join(root, '.github/workflows');

const indent = (line) => line.length - line.trimStart().length;

// The `on:` block: does it trigger on pull_request, and is that trigger filtered by paths?
export function pullRequestTrigger(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^on:\s*$/.test(l));
  assert.ok(start >= 0, 'the workflow has no `on:` block');
  let has = false;
  let filtered = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (indent(line) === 0) break; // the next top-level key
    if (indent(line) === 2 && /^ {2}pull_request:\s*$/.test(line)) {
      has = true;
      for (let j = i + 1; j < lines.length; j++) {
        const inner = lines[j];
        if (!inner.trim() || inner.trimStart().startsWith('#')) continue;
        if (indent(inner) <= 2) break;
        if (/^ {4}paths(-ignore)?:/.test(inner)) filtered = true;
      }
    }
  }
  return { has, filtered };
}

// Every job and whether pull_request can enter it.
export function jobs(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  assert.ok(start >= 0, 'the workflow has no `jobs:` block');
  const out = [];
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (indent(line) === 0) break;
    if (indent(line) === 2 && /^ {2}[A-Za-z0-9_.-]+:\s*$/.test(line)) {
      cur = { name: line.trim().replace(/:$/, ''), condition: null };
      out.push(cur);
      continue;
    }
    const m = /^ {4}if:\s*(.+)$/.exec(line);
    if (m && cur && cur.condition === null) cur.condition = m[1].trim();
  }
  return out.map((j) => ({ ...j, admitsPullRequest: j.condition === null || j.condition.includes('pull_request') }));
}

const files = readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));

test('every path-filtered pull_request trigger reaches at least one job', () => {
  const broken = [];
  const covered = [];
  for (const f of files) {
    const text = readFileSync(join(wfDir, f), 'utf8');
    const trig = pullRequestTrigger(text);
    if (!trig.has || !trig.filtered) continue;
    covered.push(f);
    const js = jobs(text);
    const admitting = js.filter((j) => j.admitsPullRequest);
    if (admitting.length === 0) {
      broken.push(`${f}: pull_request is filtered by paths, and all ${js.length} job(s) exclude it (${js.map((j) => `${j.name}: ${j.condition}`).join('; ')})`);
    }
  }
  assert.ok(covered.length > 0, 'no workflow has a path-filtered pull_request trigger, so this test is measuring nothing');
  assert.deepEqual(broken, [], `a pull_request trigger that no job can enter is a run that measures nothing:\n${broken.join('\n')}`);
});

test('the checker reports a path-filtered trigger whose only job excludes pull_request', () => {
  const text = [
    'name: example',
    'on:',
    '  push:',
    '    branches: [main]',
    '  pull_request:',
    '    paths:',
    "      - 'compiler/backend/llvm.js'",
    'jobs:',
    '  one:',
    '    name: the only job',
    "    if: github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/main'",
    '    runs-on: ubuntu-latest',
    '',
  ].join('\n');
  const trig = pullRequestTrigger(text);
  assert.equal(trig.has, true);
  assert.equal(trig.filtered, true, 'the synthetic workflow must be read as path-filtered');
  const js = jobs(text);
  assert.equal(js.length, 1);
  assert.equal(js[0].admitsPullRequest, false, 'the condition above excludes pull_request and the checker must say so');
});

test('the checker admits a job with no condition, and one that names pull_request', () => {
  const noCondition = ['on:', '  pull_request:', '    paths:', "      - 'a'", 'jobs:', '  one:', '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(jobs(noCondition)[0].admitsPullRequest, true);
  const names = ['on:', '  pull_request:', '    paths:', "      - 'a'", 'jobs:', '  one:', "    if: github.event_name == 'pull_request' || github.ref == 'refs/heads/main'", '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(jobs(names)[0].admitsPullRequest, true);
});

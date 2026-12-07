// The gated jobs in ci.yml carry an `if:` that admits a tag push, and tests/ci_tag_gate.test.js
// proves each condition does the right thing under a tag event and under a branch event. None of that
// matters if the workflow never runs on a tag: a workflow with `push.branches` and no `push.tags` is
// not triggered by a tag ref at all, so the conditions are never evaluated and the gate is decoration.
// That was the state of this file: the trigger was missing, no run has ever executed on a tag, and
// ci_tag_gate.test.js could not see it because it reads the jobs and not the trigger.
//
// This test reads the trigger. It is deliberately two-sided: the checker is driven with a fixture that
// has branches and no tags, and it must report the trigger missing, so a checker that always answered
// "fine" would fail here rather than pass quietly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CI = join(root, '.github/workflows/ci.yml');

// The `on.push` block, as { branches: [], tags: [] }. Anything this cannot read throws, so a rewrite
// in a form the test does not understand turns it red instead of passing unread.
function pushTrigger(text, file = '<fixture>') {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => /^on:\s*$/.test(l));
  if (at < 0) throw new Error(`${file}: no top-level on: block`);
  const out = { branches: [], tags: [] };
  let inPush = false;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // the next top-level key ends the block
    if (/^\s{2}push:\s*$/.test(line)) {
      inPush = true;
      continue;
    }
    if (/^\s{2}\S/.test(line)) {
      inPush = false;
      continue;
    }
    if (!inPush) continue;
    const m = /^\s{4}(branches|tags):\s*(.+)$/.exec(line);
    if (!m) continue;
    const items = m[2].trim().replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    out[m[1]] = items;
  }
  return out;
}

// A tag pattern is a glob: `v*` must accept the version tags this project makes.
function matches(pattern, tag) {
  const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  return re.test(tag);
}

test('ci.yml runs on a version tag, so the tag clauses in its jobs can fire', () => {
  const trigger = pushTrigger(readFileSync(CI, 'utf8'), 'ci.yml');
  const tags = trigger.tags;
  assert.ok(tags.length > 0, 'on.push has no tags: a tag push runs no job in this workflow, so no tag-gated job can ever run on a tag');
  assert.ok(tags.some((p) => matches(p, 'v1.0.1')), `on.push.tags is ${JSON.stringify(tags)}, which does not match v1.0.1`);
});

test('a branch push stays cheap: main is still the only branch', () => {
  const trigger = pushTrigger(readFileSync(CI, 'utf8'), 'ci.yml');
  assert.deepEqual(trigger.branches, ['main']);
});

test('the checker reports a trigger-less workflow instead of passing it', () => {
  const fixture = [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [main]',
    '  workflow_dispatch:',
    'jobs:',
    '  smoke:',
    '    runs-on: ubuntu-latest',
    '',
  ].join('\n');
  const trigger = pushTrigger(fixture);
  assert.deepEqual(trigger.branches, ['main']);
  assert.deepEqual(trigger.tags, []);
  assert.throws(() => {
    assert.ok(trigger.tags.length > 0, 'on.push has no tags');
  }, /no tags/);
});

test('a tag pattern that does not cover the versions this project makes is not a trigger', () => {
  const fixture = [
    'name: CI',
    'on:',
    '  push:',
    '    branches: [main]',
    "    tags: ['release-*']",
    'jobs:',
    '  smoke:',
    '    runs-on: ubuntu-latest',
    '',
  ].join('\n');
  const trigger = pushTrigger(fixture);
  assert.deepEqual(trigger.tags, ['release-*']);
  assert.equal(trigger.tags.some((p) => matches(p, 'v1.0.1')), false);
});

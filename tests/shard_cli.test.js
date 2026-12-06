// The shard step's own command line, run through the shard tool.
//
// On run 47659737920 all eight shards died in 2.5 minutes inside argument parsing:
// `test-shard: --shard k needs --shards N`. The workflow sends `--shard=3 --shards=8`; the parser
// looked for `--shard` as a separate element and found nothing. What hid it was the check: every
// hand-typed plan used the space form the usage line documents, so the form the workflow actually
// issues was never the form under test.
//
// So this test does not type the argv. It reads the `run:` line out of .github/workflows/ci.yml,
// substitutes the matrix values the runner would substitute, and runs that exact string through
// tools/test-shard.mjs. If the workflow and the parser disagree again, this fails instead of the
// dispatch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failuresWithDetail } from '../tools/tap-detail.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = join(ROOT, '.github', 'workflows', 'ci.yml');
const TOOL = join(ROOT, 'tools', 'test-shard.mjs');

const yml = readFileSync(WORKFLOW, 'utf8');
const lines = yml.split('\n');

// The one step that runs a shard of the battery. `--run` is what makes it the runner and not the
// planner or the gate, so it is the discriminator rather than the step's name.
const shardSteps = lines
  .map((l) => l.match(/^\s*run:\s*(node\s+tools\/test-shard\.mjs\b.*--run\b.*)$/))
  .filter(Boolean)
  .map((m) => m[1].trim());

test('the workflow has exactly one shard-run step, and it passes a shard and a count', () => {
  assert.equal(shardSteps.length, 1, `found ${shardSteps.length} run steps for tools/test-shard.mjs --run in ci.yml`);
  assert.match(shardSteps[0], /--shard[= ]/, 'the step does not pass a shard index at all');
  assert.match(shardSteps[0], /--shards[= ]/, 'the step does not pass a shard count at all');
});

// The count is the matrix, not a literal in this test: adding a shard to ci.yml should change what
// this checks, not break it.
const matrixLine = lines.find((l) => /^\s*shard:\s*\[.*\]\s*$/.test(l));
const shardIds = matrixLine
  ? matrixLine.replace(/^\s*shard:\s*\[|\]\s*$/g, '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n))
  : [];

test('the matrix names eight shards, 0 through 7', () => {
  assert.deepEqual(shardIds, [0, 1, 2, 3, 4, 5, 6, 7]);
});

function argvFor(k) {
  const expanded = shardSteps[0]
    .replace(/\$\{\{\s*matrix\.shard\s*\}\}/g, String(k))
    .replace(/\$\{\{\s*strategy\.job-total\s*\}\}/g, String(shardIds.length));
  assert.ok(!/\$\{\{/.test(expanded), `an expression in the shard step was not substituted: ${expanded}`);
  const words = expanded.split(/\s+/);
  assert.equal(words[0], 'node');
  assert.equal(words[1], 'tools/test-shard.mjs');
  // --plan, not --run: same argument parsing, no tests executed. The parse is the thing under test.
  return words.slice(2).map((w) => (w === '--run' ? '--plan' : w));
}

function planWith(k) {
  const argv = argvFor(k);
  const r = spawnSync(process.execPath, [TOOL, ...argv], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(
    r.status,
    0,
    `the workflow's own argv was rejected by tools/test-shard.mjs: ${JSON.stringify(argv)}\n${r.stderr.trim()}`,
  );
  assert.doesNotMatch(r.stderr, /needs --shards|must be 0\.\./, `parser complained on the workflow's argv: ${r.stderr.trim()}`);
  return JSON.parse(r.stdout);
}

test("the workflow's exact argv is accepted, and yields the eight expected shards", () => {
  const plans = shardIds.map(planWith);
  assert.deepEqual(plans.map((p) => p.shard), shardIds);
  assert.deepEqual(plans.map((p) => p.of), shardIds.map(() => shardIds.length));

  const seen = new Map();
  for (const p of plans) {
    assert.ok(p.files.length > 0, `shard ${p.shard} of ${p.of} was given no files`);
    for (const f of p.files) {
      assert.ok(!seen.has(f), `${f} is in shard ${seen.get(f)} and shard ${p.shard}`);
      seen.set(f, p.shard);
    }
  }

  // The union is the battery. `--expected` is the tool's own statement of the whole list, so this
  // compares the split against the same source the gate uses rather than a copy of it here.
  const e = spawnSync(process.execPath, [TOOL, '--expected'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(e.status, 0, e.stderr);
  const expected = e.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  assert.ok(expected.length > 0);
  assert.deepEqual([...seen.keys()].sort(), expected.slice().sort());
});

test("a shard's report is uploaded in a way that fails when there is no report", () => {
  // "No files were found" is the signature of a shard that never ran. The uploader's default is to
  // warn and let the job look fine, which would make a dead shard a green job with a hole in it.
  const start = lines.findIndex((l) => /name:\s*Upload this shard's report/.test(l));
  assert.ok(start >= 0, "the shard report upload step is gone from ci.yml");
  const step = lines.slice(start, start + 12).join('\n');
  assert.match(step, /if:\s*always\(\)/, 'the report must upload on a red shard too, or a failure looks like a missing shard');
  assert.match(step, /shard-\$\{\{\s*matrix\.shard\s*\}\}\.json/, 'the upload no longer points at the per-shard report');
  assert.match(step, /if-no-files-found:\s*error/, 'a shard that wrote no report must fail the job, not warn');
});

test('a failing TAP test keeps its diagnostic, and a bare name is not a report', () => {
  // The shape node's tap reporter writes: the name on `not ok`, the reason in the block below it.
  const tap = [
    'TAP version 13',
    'not ok 1 - reactive store page interactions on js',
    '  ---',
    "  failureType: 'testCodeFailure'",
    "  error: 'The expression evaluated to a falsy value: assert.ok(page)'",
    "  code: 'ERR_ASSERTION'",
    "  location: '/w/tests/reactive_web.test.js:16:60'",
    '  ...',
    'ok 2 - something that passed',
    '1..2',
    '# tests 2',
    '# pass 1',
    '# fail 1',
  ].join('\n');
  const f = failuresWithDetail(tap);
  assert.equal(f.length, 1);
  assert.equal(f[0].name, 'reactive store page interactions on js');
  assert.match(f[0].detail, /assert\.ok\(page\)/);
  assert.match(f[0].detail, /reactive_web\.test\.js:16:60/);

  // A `not ok` with nothing under it yields an empty detail, which is what the shard runner
  // refuses: it fails the job rather than printing a red with no reason.
  const bare = failuresWithDetail('not ok 1 - a name and nothing else\n1..1\n');
  assert.equal(bare.length, 1);
  assert.equal(bare[0].detail, '');
});

test("the shard's TAP files are uploaded with its report", () => {
  const start = lines.findIndex((l) => /name:\s*Upload this shard's report/.test(l));
  const step = lines.slice(start, start + 16).join('\n');
  assert.match(step, /shard-\$\{\{\s*matrix\.shard\s*\}\}-\*\.tap/, 'the TAP files must upload with the report, or a red shard hides its diagnostic');
});

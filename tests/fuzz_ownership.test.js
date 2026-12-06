// tools/fuzz_ownership.mjs asks whether the checker ACCEPTS a program the ownership model says it
// must refuse, and records what such a program does when it runs. This test keeps that answer
// fixed: no new hole, no over-refusal, and the one hole that is written down stays exactly one
// hole. When the closure hole is closed the count changes and this test says so, which is the
// point - the list is a record, not a shrug.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/fuzz_ownership.mjs');
const KNOWN = 'closure-captures-a-borrowed-local';

const run = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', timeout: 120000 });

test('the ownership fuzz finds no new hole and no over-refusal', () => {
  const r = run(['--json', '--strict', '--allow', KNOWN]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.holes, 0, 'a program the model says must be refused was accepted');
  assert.equal(out.surprises, 0, 'a program the model says is fine was refused');
});

test('the one known hole is the closure that captures a block local, and it is still a hole', () => {
  const out = JSON.parse(run(['--json', '--allow', KNOWN]).stdout);
  const known = out.results.filter((x) => x.expect === 'refuse' && x.accepted);
  assert.equal(new Set(known.map((x) => x.shape)).size, 1);
  assert.equal(known[0].shape, KNOWN);
  // Every element kind: a Copy one and one that owns a buffer are both accepted, and both run.
  assert.equal(known.length, 3);
  for (const k of known) {
    assert.equal(k.run.status, 0);
    assert.equal(typeof k.run.stdout, 'string');
  }
  // The shapes that must be refused and are: the block escape, the call result, the store through a
  // reference, the returned block value.
  const refused = new Set(out.results.filter((x) => x.expect === 'refuse' && !x.accepted).map((x) => x.shape));
  for (const shape of ['ref-outlives-block/one-statement', 'ref-returned-from-block', 'borrow-stored-through-a-reference', 'ref-arrives-as-a-call-result']) {
    assert.ok(refused.has(shape), `${shape} must be refused`);
  }
});

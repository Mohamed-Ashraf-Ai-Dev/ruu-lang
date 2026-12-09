// tools/fuzz_ownership.mjs asks whether the checker ACCEPTS a program the ownership model says it
// must refuse, and records what such a program does when it runs. The answer is now zero: every
// program in it is refused with the code its shape deserves, and none of the programs that must be
// accepted is refused. This test is the signal - put the closure capture hole back and it fails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tool = join(root, 'tools/fuzz_ownership.mjs');
// The shape that was a hole until the capture rule landed (b1821ea). It is no longer exempt: the
// tool with --strict and no --allow reports 0 holes and 0 surprises over 29 shapes, so the exemption
// was hiding nothing but a regression of the shape it named. The name stays for the case below.
const KNOWN = 'closure-captures-a-borrowed-local';

const run = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', timeout: 120000 });

test('the ownership fuzz finds no new hole and no over-refusal', () => {
  const r = run(['--json', '--strict']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.holes, 0, 'a program the model says must be refused was accepted');
  assert.equal(out.surprises, 0, 'a program the model says is fine was refused');
});

test('no shape is a hole, including the closure that captures a block local', () => {
  const out = JSON.parse(run(['--json']).stdout);
  const known = out.results.filter((x) => x.expect === 'refuse' && x.accepted);
  assert.deepEqual(known, [], 'a program the model says must be refused was accepted');
  // The closure shape is refused for every element kind, and by E0707.
  const closure = out.results.filter((x) => x.shape === KNOWN);
  assert.equal(closure.length, 3);
  for (const c of closure) assert.deepEqual(c.codes, ['E0707']);
  // The shapes that must be refused and are: the block escape, the call result, the store through a
  // reference, the returned block value.
  const refused = new Set(out.results.filter((x) => x.expect === 'refuse' && !x.accepted).map((x) => x.shape));
  for (const shape of ['ref-outlives-block/one-statement', 'ref-returned-from-block', 'borrow-stored-through-a-reference', 'ref-arrives-as-a-call-result']) {
    assert.ok(refused.has(shape), `${shape} must be refused`);
  }
});

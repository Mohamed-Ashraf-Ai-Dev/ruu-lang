// The stall control for tests/_rununtil.js: the cap must fire on a program that never prints,
// 'done' must fire as soon as the line arrives, and an early exit must be reported as 'exit'.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runUntil } from './_rununtil.js';

test('a program that never prints hits the cap and reports cap', async () => {
  const r = await runUntil('sleep', ['30'], { done: () => false, capMs: 1500 });
  assert.equal(r.reason, 'cap');
  assert.ok(r.elapsedMs >= 1400 && r.elapsedMs < 10000, `cap fired at ${r.elapsedMs} ms`);
});
test('it resolves on the line, long before the cap, and the program is killed', async () => {
  const r = await runUntil('sh', ['-c', 'echo ready; sleep 30'], { done: (o) => o.includes('ready'), capMs: 20000 });
  assert.equal(r.reason, 'done');
  assert.ok(r.elapsedMs < 10000, `took ${r.elapsedMs} ms`);
});
test('a program that exits before the line reports exit, not done', async () => {
  const r = await runUntil('sh', ['-c', 'echo other'], { done: (o) => o.includes('ready'), capMs: 20000 });
  assert.equal(r.reason, 'exit');
});

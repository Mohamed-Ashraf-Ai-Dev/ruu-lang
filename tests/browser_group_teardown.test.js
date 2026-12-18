// The teardown contract in tests/browser_group.mjs, proved without a browser.
//
// Run 50058120237 lane 0 of 4 lost a file to a Chrome that took 13.56 s to answer /json, and the
// same afternoon lost tests/gl_wasm.test.js on other heads to "webgl2:denied" - both are what a
// loaded runner looks like from inside a test. Leftover browser processes are what loads it, so the
// three properties below are the ones that decide whether a lane's numbers mean anything:
//
//   1. a browser spawned here is its own group, and teardown kills the group rather than the process;
//   2. a browser that exits on its own still has its group killed - the children are the writers,
//      and the old teardown returned early on `exitCode !== null` and left them running;
//   3. teardown never signals a group it did not create, because a child spawned without detaching
//      shares the test file's group and -pid would kill the file mid-test.
//
// `sleep` stands in for Chrome: what is under test is the process-group handling, not the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { spawnBrowser, stopBrowser, groupAlive } from './browser_group.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a browser spawned here is a group leader, and teardown kills the whole group', async () => {
  const b = spawnBrowser('bash', ['-c', 'sleep 300 & sleep 300 & wait'], { stdio: 'ignore' });
  await sleep(100);
  assert.equal(groupAlive(b.pid), true, 'the browser group should be alive while it runs');
  await stopBrowser(b);
  assert.equal(groupAlive(b.pid), false, 'the group and its children must be gone after teardown');
});

test('a browser that exits on its own still has its group killed', async () => {
  // The leader exits at once and leaves a child in its group: exactly the shape that used to survive,
  // because stopBrowser() returned early when the browser process had already exited.
  const b = spawnBrowser('bash', ['-c', 'sleep 300 & exit 0'], { stdio: 'ignore' });
  await sleep(200);
  assert.notEqual(b.exitCode, null, 'the stand-in browser should have exited on its own');
  assert.equal(groupAlive(b.pid), true, 'its child is still in the group, which is the leak');
  await stopBrowser(b);
  assert.equal(groupAlive(b.pid), false, 'teardown must kill a group whose leader has already exited');
});

test('teardown never signals a group it did not create', async () => {
  // Spawned without detaching, so this child shares the runner's group. Signalling -pid here would
  // kill the test file itself, so the assertion is that we are still running afterwards.
  const plain = spawn('bash', ['-c', 'sleep 300'], { stdio: 'ignore' });
  await sleep(100);
  await stopBrowser(plain);
  assert.notEqual(plain.exitCode === null && plain.signalCode === null, true, 'the plain child should be dead');
  assert.doesNotThrow(() => process.kill(process.pid, 0), 'the test file must survive its own teardown');
});

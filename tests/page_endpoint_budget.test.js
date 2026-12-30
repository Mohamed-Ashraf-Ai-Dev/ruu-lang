// RATIO-INDEPENDENT: it launches no browser and draws nothing - the connect function, the clock and the launcher's exit are all injected fakes - so there is no page, no canvas and no pixel for a ratio to change.
// The probe's connect budget, without a browser.
//
// tests/backend-html.test.js drives a real page in headless Chrome and resolved its endpoint by
// retrying the socket five times with sleeps of 100, 200, 300 and 400 ms - about one second - for a
// port the launcher's own comment says is "bound but not accepting yet". It cost gate runs
// 50731905397 and 52705760151, and both reported "the websocket to it failed 5 times over 5 tries",
// which reads as a broken browser and was only an impatient one.
//
// These tests are the measurement that the replacement is not the same coin flip: a socket that
// refuses for 1.5 s is one the counted loop cannot survive and the budgeted one connects to, and a
// launcher that died is reported as dead rather than as slow. The clock is injected, so none of this
// really sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePageEndpoint } from './_page_endpoint.mjs';

const LINE = 'DevTools listening on ws://127.0.0.1:9800/devtools/browser/abc';

// A clock that only moves when the code sleeps, so "waited" is exact and the test is instant.
function clock() {
  let t = 0;
  return { now: () => t, sleepFn: async (ms) => { t += ms; }, advance: (ms) => { t += ms; } };
}

// The browser-level CDP socket, answering the two calls the resolver makes over it.
function browserStub() {
  return {
    send: async (method) => (method === 'Target.getTargets'
      ? { result: { targetInfos: [{ type: 'page', targetId: 'T1' }] } }
      : { result: {} }),
  };
}

// The loop this file replaced, kept here as the control. It is the old shape exactly: five attempts,
// sleeps of 100 * attempt, no clock and no death check.
async function countedLoop({ connectBrowser, sleepFn }) {
  const tries = 5;
  let browser = null, lastErr = null;
  for (let attempt = 1; attempt <= tries && !browser; attempt++) {
    try { browser = await connectBrowser('ws://127.0.0.1:9800/devtools/browser/abc'); } catch (e) {
      lastErr = e;
      if (attempt < tries) await sleepFn(100 * attempt);
    }
  }
  if (!browser) throw new Error(`the websocket to it failed ${tries} times over ${tries} tries: ${lastErr && lastErr.message}`);
  return browser;
}

// A socket that refuses until the injected clock has reached `untilMs`, then opens.
function refusesUntil(c, untilMs) {
  let calls = 0;
  return {
    connectBrowser: async () => {
      calls++;
      if (c.now() < untilMs) throw new Error('websocket to ws://127.0.0.1:9800/devtools/browser/abc failed');
      return browserStub();
    },
    attempts: () => calls,
  };
}

const base = (c) => ({
  getErr: () => LINE,
  getListen: () => 'ws://127.0.0.1:9800/devtools/browser/abc',
  isDead: () => false,
  getExit: () => ({ exitCode: null, signalCode: null }),
  pollJson: async () => [],
  budgetMs: 60000,
  sleepFn: c.sleepFn,
  now: c.now,
});

test('the five-try loop cannot survive a socket that refuses for 1.5s', async () => {
  const c = clock();
  const s = refusesUntil(c, 1500);
  await assert.rejects(countedLoop({ connectBrowser: s.connectBrowser, sleepFn: c.sleepFn }), /failed 5 times over 5 tries/);
  // What it spent: 100 + 200 + 300 + 400 ms of sleep. That is the whole budget the old loop had,
  // and it is why a runner that took 1.5 s to start accepting lost the run.
  assert.equal(c.now(), 1000);
});

test('the budget connects to the same socket and says how long it waited', async () => {
  const c = clock();
  const s = refusesUntil(c, 1500);
  const found = await resolvePageEndpoint({ ...base(c), connectBrowser: s.connectBrowser });
  assert.equal(found.via, 'line');
  assert.match(found.pageWsUrl, /\/devtools\/page\/T1$/);
  assert.ok(found.waitedMs >= 1500, `waited ${found.waitedMs}ms, which is less than the socket refused`);
  assert.ok(found.attempts > 5, `took ${found.attempts} attempts, so the counted loop's five would have failed`);
});

test('two refusals then the announced socket connects, with backoff between attempts and not after the last', async () => {
  const c = clock();
  const sleeps = [];
  const page = browserStub();
  let attempts = 0;
  const found = await resolvePageEndpoint({
    ...base(c),
    sleepFn: async (ms) => { sleeps.push(ms); c.advance(ms); },
    connectBrowser: async () => { attempts++; if (attempts < 3) throw new Error('websocket refused'); return page; },
  });
  assert.equal(found.via, 'line');
  assert.equal(attempts, 3, 'the third attempt is the one that connected');
  assert.deepEqual(sleeps, [100, 150], 'the backoff runs between attempts and not after the last one');
});

test('a launcher that died after printing its line is dead, not slow', async () => {
  const c = clock();
  let died = false;
  const err = await resolvePageEndpoint({
    ...base(c),
    connectBrowser: async () => { died = true; throw new Error('websocket to ws://127.0.0.1:9800/devtools/browser/abc failed'); },
    isDead: () => died,
    getExit: () => ({ exitCode: 21, signalCode: null }),
  }).then(() => null, (e) => e);
  assert.ok(err, 'a dead launcher must not resolve');
  assert.match(err.message, /and then exited \(exit code 21\)/);
  assert.match(err.message, /dead launcher and not a slow one/);
  assert.doesNotMatch(err.message, /failed 5 times over 5 tries|never opened/);
});

test('a browser still running at the end of the budget names the wait, the attempts and the budget', async () => {
  const c = clock();
  const err = await resolvePageEndpoint({
    ...base(c),
    connectBrowser: async () => { throw new Error('websocket to ws://127.0.0.1:9800/devtools/browser/abc failed'); },
  }).then(() => null, (e) => e);
  assert.ok(err, 'an unreachable socket must not resolve');
  assert.match(err.message, /was still running/);
  assert.match(err.message, /waited \d+ms over \d+ connect attempt\(s\), the whole budget of \d+ms/);
  // It must not read as a death: that state names an exit code, and this one has none.
  assert.doesNotMatch(err.message, /exited \(exit code|is a dead launcher and not a slow one/);
});

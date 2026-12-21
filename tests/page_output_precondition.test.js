// AN EMPTY DUMP IS A PRECONDITION ABOUT THE INSTRUMENT, NOT A VERDICT ABOUT THE PROGRAM.
//
// Run 50257314102 reported tests/canvas_host.test.js's js variant as "the page produced no output
// (dump 0 bytes, no <pre id="out"> in it); ok lines 0 of 93 expected" - 93 failed assertions about
// the canvas program - while the wasm variant of the same check passed in 8,953 ms in the same run.
// Nothing about the program had been observed. Same shape as a missing emulator read as a device red.
//
// This file PRODUCES the condition with a real browser rather than describing it, and asserts the
// named outcome. It also asserts the gate is still not blind: a page that prints and then hangs is a
// program that did not finish, and must stay a product failure with the assertions that read it. A
// precondition that swallowed that case would make a red go away by making the check blind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dumpPageWhenReady, requirePageOutput, PageUnavailableError } from './_chrome_page.mjs';

const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);
const dir = mkdtempSync(join(tmpdir(), 'ruu-page-unavailable-'));

test('a page that produces nothing is a NAMED precondition, and asserts nothing about the program', { skip: !chrome && 'no chrome on this machine', timeout: 120000 }, async () => {
  const page = join(dir, 'silent.html');
  writeFileSync(page, '<!doctype html><html><body><pre id="out"></pre><script>/* loads, writes nothing, never sets data-ready */</script></body></html>');
  const dumpPath = join(dir, 'page-unavailable.html');
  const result = await dumpPageWhenReady('file://' + page, { deadlineMs: 1500 });
  let thrown = null;
  try { requirePageOutput(result, { dumpPath, deadlineMs: 1500 }); } catch (e) { thrown = e; }

  assert.ok(thrown, 'an empty dump must not pass the precondition - otherwise the assertions after it judge nothing');
  assert.ok(thrown instanceof PageUnavailableError, `expected PageUnavailableError, got ${thrown?.name}: ${thrown?.message}`);
  // The distinction this file exists for: a browser that produced nothing is not an assertion about
  // the page's program, and its class has to say so.
  assert.notEqual(thrown.name, 'AssertionError', 'a browser that produced nothing must not be reported in the program\'s vocabulary');
  assert.equal(thrown.outcome, 'page-produced-nothing');
  assert.equal(thrown.ready, false, 'this page never signals ready, which is the condition being produced');
  assert.ok(thrown.dumpBytes > 0, `the dump is the document chrome returned even when it says nothing; got ${thrown.dumpBytes} bytes`);
  assert.equal(thrown.preOutBytes, 0, 'the page has an output element and it is empty - the exact shape of run 50257314102');
  assert.ok(thrown.elapsedMs >= 1400, `waited ${thrown.elapsedMs} ms; expected the 1500 ms deadline to be spent`);
  assert.ok(typeof thrown.chromeVersion === 'string' && thrown.chromeVersion.length > 0, `chrome version not reported: ${thrown.chromeVersion}`);

  // The sentence a reader sees. It has to say which side failed, and where the evidence is.
  assert.match(thrown.message, /the browser produced nothing/);
  assert.match(thrown.message, /this is the instrument and not the program under test/);
  assert.match(thrown.message, /no assertion about the program has run/);
  assert.match(thrown.message, /never signalled ready/);
  assert.match(thrown.message, /browser version Chrome\/\d+/);
  assert.match(thrown.message, /failure dump /);

  assert.equal(thrown.dumpPath, dumpPath);
  assert.ok(existsSync(dumpPath), 'the failure dump has to be on disk for whoever reads this next');
  assert.ok(readFileSync(dumpPath, 'utf8').length > 0, 'a failure dump of 0 bytes would be the same defect one layer down');
});

test('a page that prints and then never finishes stays a PRODUCT failure, not a precondition', { skip: !chrome && 'no chrome on this machine', timeout: 120000 }, async () => {
  const page = join(dir, 'prints-then-hangs.html');
  writeFileSync(page, '<!doctype html><html><body><pre id="out">ok one\nok two\n</pre><script>/* prints, then never sets data-ready: the program did not finish */</script></body></html>');
  const dumpPath = join(dir, 'short-unavailable.html');
  const result = await dumpPageWhenReady('file://' + page, { deadlineMs: 1200 });
  assert.equal(result.ready, false, 'this page is the one that hangs after printing, so it must not be ready');
  // No throw: there is output, so the verdict belongs to the assertions that read it. This is the
  // half of the change that keeps it honest.
  assert.doesNotThrow(() => requirePageOutput(result, { dumpPath, deadlineMs: 1200 }));
  assert.equal(existsSync(dumpPath), false, 'a page that produced output must not write a failure dump');
});

test('a browser that never launched is a DIFFERENT outcome from a page that produced nothing', () => {
  // No browser needed: the distinction is in the precondition, and it is the distinction a reader
  // needs, because "chrome would not start" and "chrome started and the page said nothing" have
  // different owners and different fixes.
  const page = {
    html: '', ready: false, elapsedMs: 40, boot: null, error: 'chrome could not be spawned',
    chromeVersion: null,
    launchError: { name: 'ChromeLaunchError', outcome: 'chrome-launch-failed', message: 'chrome could not be spawned (google-chrome): ENOENT', stderr: 'ENOENT: no such file', waitedMs: 40 },
  };
  let thrown = null;
  try { requirePageOutput(page, { dumpPath: null, deadlineMs: 30000 }); } catch (e) { thrown = e; }
  assert.ok(thrown instanceof PageUnavailableError, `expected PageUnavailableError, got ${thrown?.name}`);
  assert.equal(thrown.outcome, 'page-never-launched');
  assert.match(thrown.message, /launch FAILED \(chrome-launch-failed\)/);
  assert.match(thrown.message, /ENOENT/);
});

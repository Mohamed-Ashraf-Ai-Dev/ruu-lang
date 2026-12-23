// RATIO-INDEPENDENT: the pages this loads draw no canvas. Each one fails in a named way - no output
// box, ready and silent, never ready, ran short - and the assertion is the classifier's verdict on the
// dump. No pixel is measured, so there is no device pixel ratio for this file to be wrong about.
// The canvas failure classifier has to bite on a page that fails, or it is a word in a message.
//
// The failure it was written for is real: two unrelated branches went red on 9 Dec (runs 48393289918
// and 48397535819) with "the page produced no output (dump 207669 bytes, pre#out 0 bytes); ok lines 0
// against the floor of 90", and that sentence cannot say whether the page had no output box, wrote
// nothing after signalling ready, never signalled ready, or ran short. Each is a different bug with a
// different owner.
//
// So this file runs the classifier against pages built to fail in exactly those ways, in the same
// headless Chrome the canvas host test uses, and against the dump it writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dumpPageWhenReady } from './_chrome_page.mjs';
import { classifyCanvasFailure, captureCanvasDump, CANVAS_FAILURE_VERDICTS } from './_canvas_failure.mjs';

const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const chrome = have('google-chrome', ['--version']);
const dir = mkdtempSync(join(tmpdir(), 'ruu-cvfail-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const page = (name, body) => {
  const p = join(dir, name);
  writeFileSync(p, `<!doctype html><html><body>${body}</body></html>`);
  return 'file://' + p;
};

test('the four verdicts are the four defects, named', () => {
  assert.deepEqual(CANVAS_FAILURE_VERDICTS, ['no-output-element', 'ready-and-silent', 'never-ready', 'ran-short']);
  assert.equal(classifyCanvasFailure({ html: '<html><body>no box here</body></html>', ready: true }), 'no-output-element');
  assert.equal(classifyCanvasFailure({ html: '<pre id="out"></pre>', ready: true }), 'ready-and-silent');
  assert.equal(classifyCanvasFailure({ html: '<pre id="out"></pre>', ready: false }), 'never-ready');
  assert.equal(classifyCanvasFailure({ html: '<pre id="out">ok a\nok b\n</pre>', ready: true }), 'ran-short');
});

test('a real page that signals ready and writes nothing is named ready-and-silent', { skip: !chrome && 'google-chrome not installed' }, async () => {
  const url = page('silent.html', '<pre id="out"></pre><script>document.body.dataset.ready = "1";</script>');
  const r = await dumpPageWhenReady(url, { deadlineMs: 5000 });
  assert.equal(r.ready, true, `the fixture did not signal ready: ${JSON.stringify({ ready: r.ready, boot: r.boot, error: r.error })}`);
  assert.equal(classifyCanvasFailure({ html: r.html, ready: r.ready }), 'ready-and-silent');
});

test('a real page that never signals ready is named never-ready', { skip: !chrome && 'google-chrome not installed' }, async () => {
  const url = page('silent-no-ready.html', '<pre id="out"></pre>');
  const r = await dumpPageWhenReady(url, { deadlineMs: 1200 });
  assert.equal(r.ready, false, 'the fixture signalled ready, so it cannot test the never-ready case');
  assert.equal(classifyCanvasFailure({ html: r.html, ready: r.ready }), 'never-ready');
});

test('a real page with no output box is named no-output-element', { skip: !chrome && 'google-chrome not installed' }, async () => {
  const url = page('nobox.html', '<p>a page without the box</p><script>document.body.dataset.ready = "1";</script>');
  const r = await dumpPageWhenReady(url, { deadlineMs: 5000 });
  assert.equal(classifyCanvasFailure({ html: r.html, ready: r.ready }), 'no-output-element');
});

test('the dump the message points at contains the page that failed', { skip: !chrome && 'google-chrome not installed' }, async () => {
  const marker = 'the-page-that-failed-' + process.pid;
  const url = page('marked.html', `<pre id="out"></pre><!-- ${marker} --><script>document.body.dataset.ready = "1";</script>`);
  const r = await dumpPageWhenReady(url, { deadlineMs: 5000 });
  const verdict = classifyCanvasFailure({ html: r.html, ready: r.ready });
  const path = captureCanvasDump({ html: r.html, tag: `control-${verdict}`, dir });
  assert.ok(readFileSync(path, 'utf8').includes(marker), `the dump at ${path} is not the page that failed`);
});

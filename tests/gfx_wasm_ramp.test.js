// gfx_wasm_ramp: the same coverage ramp through a SECOND surface, in a browser.
//
// tests/gfx_coverage_ramp pins what gfx::mix_channel computes, built for llvm and run natively. That
// is one surface. The rasterizer exists in four Ruu copies plus a C row blend, and the sentence this
// test keeps true is the one a person on a phone lives: the native surface and the browser agree
// about coverage. So this builds the same ramp for wasm, opens the generated page in Chrome, runs it,
// and asserts the 256 values against the same arithmetic the browser sink uses.
//
// THE PAGE IS DRIVEN AND READ OVER THE DEBUGGING PROTOCOL, NOT DUMPED ON A CLOCK. The previous form
// launched Chrome with --virtual-time-budget and --dump-dom: the page's clock advances whenever its
// task queue is idle, so a 40 s budget could expire while WebAssembly.compile was still running on a
// background thread - which is not a posted task - and the dump then caught an empty output box. That
// is how the same tree answered differently by event: pull_request 52916044327 green on df772339, push
// 52923207799 red on df772339, and dispatch 52904052708 red on 6dee37e7 while pull_request 52904060179
// and push 52908714293 were green on that same sha. A heavier event means more contention, and a
// budget measured in virtual time is the one thing contention can eat. Nothing here waits on a clock:
// the page records how far it got on the body as data-boot and this waits for its own last stage,
// run-finished, against a wall-clock deadline.
//
// THREE OUTCOMES, AND ONLY THE THIRD IS ABOUT PIXELS. A page that never reached run-finished is NOT
// MEASURED, and says so with its boot record quoted; a page that finished and printed no coverage row
// is NOT MEASURED too; only a page that produced rows can be wrong about what they contain. The old
// form reported all three as "0 !== 256", accusing the pixels of something that never got as far as
// having pixels - and it never quoted the boot record, so the one fact that separates the three was
// the one fact the failure text left out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// RATIO-INDEPENDENT: the ramp reads one pixel per coverage value from a fixed-size canvas, and the
// rule under test is what the surface does with an 8-bit coverage value. A device pixel ratio changes
// how many backing pixels a logical pixel has; it does not change what the blend computes for a given
// coverage, which is why tests/gfx_coverage_ramp.test.js pins the same 256 values natively at ratio 1
// and this page is opened at the default scale factor.
const ZIG = process.env.RUU_ZIG;
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// runPage: open the generated page in Chrome, click its Run button, and wait for the page's OWN last
// stage rather than for a budget to run out. Returns what the page said about itself, always - a
// caller that gets boot === null knows the browser never came up, which is a different failure from
// a page that came up and stopped early.
async function runPage(file, { deadlineMs = 120000, startMs = 60000 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'ruu-wramp-prof-'));
  const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-gpu-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    `file://${file}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let ws = null;
  try {
    const endpoint = await new Promise((resolve) => {
      const done = setTimeout(() => resolve(null), startMs);
      chrome.stderr.on('data', (b) => {
        stderr += String(b);
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (m) { clearTimeout(done); resolve(m[1]); }
      });
      chrome.on('exit', () => { clearTimeout(done); resolve(null); });
    });
    if (!endpoint) return { boot: null, text: '', stderr, why: 'chrome never announced a debugging endpoint' };
    const origin = new URL(endpoint).origin.replace('ws://', 'http://');
    const targets = await (await fetch(`${origin}/json/list`)).json();
    const target = targets.find((t) => t.type === 'page');
    if (!target) return { boot: null, text: '', stderr, why: 'chrome started but opened no page target' };
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('the page target refused a debugging connection'));
    });
    let nextId = 0;
    const waiting = new Map();
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    };
    const send = (method, params) => new Promise((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    // THE CLICK HAS TO WAIT FOR THE BUTTON, and this is the defect the two 122-second failures on
    // 31 December were: run 52960892757's lane 2 at 12:20 and run 52967175944's lane 2 at 13:08 both
    // reported `NOT MEASURED: the page never reached run-finished` with boot record
    // "script-start | compile-start | compiled" AND `clicked false` in the same sentence. The page
    // attaches its click listener at the END of its script, and this connection is ready before that
    // script has necessarily run - so the click found no button, returned false, and nothing ever
    // started the program. The page then sat at "compiled" for the full 120-second deadline, which
    // reads as a hung page and was a page nobody asked to run.
    //
    // So: poll for a clickable button, click it, and confirm the click. If the page never offers one,
    // say that in its own words instead of waiting out a deadline for a stage that cannot come.
    let clicked = false;
    const clickDeadline = Date.now() + startMs;
    while (Date.now() < clickDeadline) {
      clicked = await evaluate(`(() => { const b = document.getElementById('run'); if (!b || b.disabled) return false; b.click(); return true; })()`);
      if (clicked) break;
      await sleep(25);
    }
    if (!clicked) return { boot: '', text: '', stderr, clicked: false, why: `the page never offered a clickable Run button within ${startMs} ms, so nothing was ever asked to run` };
    const read = `JSON.stringify({ boot: (document.body && document.body.dataset.boot) || '', text: ((document.getElementById('out') || {}).textContent) || '' })`;
    const deadline = Date.now() + deadlineMs;
    let state = { boot: '', text: '' };
    while (Date.now() < deadline) {
      const raw = await evaluate(read);
      try { state = JSON.parse(raw); } catch { state = { boot: '', text: '' }; }
      if (/run-finished/.test(state.boot)) break;
      await sleep(100);
    }
    return { boot: state.boot, text: state.text, stderr, clicked };
  } finally {
    try { if (ws) ws.close(); } catch { /* already closed */ }
    chrome.kill('SIGKILL');
  }
}

test('gfx: the wasm surface composites coverage in sRGB, in a browser', { skip: (!ZIG || !CHROME) && 'needs RUU_ZIG and chrome', timeout: 240000 }, async () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-wramp-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/coverage_ramp.ruu', import.meta.url).pathname;
  const gfxRoot = new URL('../examples/gfx', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '--backend=wasm', '--target=html', `--out=${join(d, 'p')}`,
    `--module-root=${gfxRoot}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const page = readFileSync(join(d, 'p', 'program.html'), 'utf8');
  assert.ok(/id="run"/.test(page), 'the generated page has a Run button for this test to click');

  const r = await runPage(join(d, 'p', 'program.html'));
  const detail = ` [boot record ${JSON.stringify(r.boot)}; ${r.why ? r.why + '; ' : ''}`
    + `clicked ${JSON.stringify(r.clicked)}; chrome stderr ${JSON.stringify(String(r.stderr).slice(0, 400))}; `
    + `first 400 chars of the box ${JSON.stringify(String(r.text || '').trim().slice(0, 400))}]`;
  // A stage the page itself named as a failure is quoted in the sentence, because "never reached
  // run-finished" and "the module did not compile" are different defects and the page already knows
  // which one it hit.
  const failedAt = /(compile-failed|instantiate-failed|window-error|unhandled-rejection)(: [^|]*)?/.exec(r.boot || '');
  const why = failedAt ? `the page stopped at ${failedAt[1]}${failedAt[2] ? failedAt[2] : ''}`
    : /run-finished/.test(r.boot || '') ? 'the page ran to completion and printed no coverage row'
    : 'the page never reached run-finished';

  // NOT MEASURED is its own outcome, not a coverage failure: the page never got as far as printing a
  // coverage row, so nothing about the surface was measured and there is no pixel to blame.
  assert.ok(/run-finished/.test(r.boot || ''),
    `NOT MEASURED: ${why}, so no coverage value was measured` + detail);

  const rows = String(r.text || '').trim().split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter((a) => a.length === 4 && a.every(Number.isFinite));
  assert.ok(rows.length > 0,
    `NOT MEASURED: ${why}, so no coverage value was measured` + detail);
  assert.equal(rows.length, 256, 'one row per coverage step, from the page' + detail);
  for (const [k, cr, cg, cb] of rows) {
    const want = Math.floor((0 * k + 255 * (255 - k) + 127) / 255);
    assert.deepEqual([cr, cg, cb], [want, want, want], `coverage ${k} of 255`);
  }
  assert.equal(rows[128][1], 127, '50% coverage is halfway between black and white');
  assert.notEqual(rows[128][1], 187, '187 is linear-light compositing: the defect this row pins');
});

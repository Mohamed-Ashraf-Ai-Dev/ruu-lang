// Read a page's DOM after the page itself says it has finished, over CDP.
//
// Why this exists: the canvas harness used to launch Chrome with --dump-dom and
// --virtual-time-budget=8000 and call whatever came back the answer. The budget is a wall-clock
// guess, and the page's program reaches the DOM through an off-thread wasm compile and instantiate,
// which consume no virtual time. So the dump could land before the program had run at all (an empty
// output box, 0 checks) or in the middle of it (89 of 93 checks). Both shapes were seen in CI, and
// both were reported as if the program had failed.
//
// Every page this repo generates sets `document.body.dataset.ready = "1"` once the program has run.
// That is the completion signal, and this waits for it in real time. A page that never becomes ready
// is still dumped, and the caller is told it timed out - the deadline is a ceiling that kills a
// hung page, not the thing that decides the run was finished.
//
// No dependency: Node 22 has a global WebSocket, and the DevTools protocol is plain JSON over it.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome prints "DevTools listening on ws://..." on stderr once the endpoint is up. Waiting for that
// line is how we learn the port, because the port is 0 (the OS picks one).
// THE TWO GL TWINS DID NOT LAUNCH THE SAME BROWSER. gl.test.js has passed these flags since before
// today - angle over swiftshader, the unsafe-swiftshader allowance, the blocklist ignored - and this
// launcher, which the wasm twin uses, passed --disable-gpu, the flag that DENIES a context. So a box
// that blocks hardware GL, or cannot reach it, killed gl_wasm and left gl.test.js alone. Run
// 50107004851 lane 3 is that shape: ten of thirteen gl_wasm tests red on
// `webgl2:denied,webgl:false,experimental-webgl:false`, on a tree that had run the same file green
// forty minutes earlier on a box that had a context.
export const GL_ARGS = ['--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-gl=angle',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
async function launchChrome(args = GL_ARGS) {
  const startedAt = Date.now();
  const profile = mkdtempSync(join(tmpdir(), 'ruu-cdp-'));
  const child = spawn('google-chrome', [
    ...args,
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let exited = null;
  child.on('exit', (code, signal) => { exited = signal ?? code; });
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ChromeLaunchError(
        `chrome printed no DevTools endpoint within 15000 ms (exit ${exited})`,
        { waitedMs: Date.now() - startedAt, exit: exited, stderr }));
    }, 15000);
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.on('exit', () => {
      clearTimeout(timer);
      reject(new ChromeLaunchError(
        `chrome exited (${exited}) before its DevTools endpoint was up`,
        { waitedMs: Date.now() - startedAt, exit: exited, stderr }));
    });
  });
  return { child, wsUrl, profile };
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(new Error('websocket error: ' + (e?.message ?? 'unknown'))));
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    }
  });
  const send = (method, params = {}, sessionId) => {
    const id = nextId++;
    const p = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return p;
  };
  return { ready, send, close: () => { try { ws.close(); } catch { /* already closed */ } } };
}

// A browser that has printed its endpoint can still refuse the socket for a moment. Giving up there
// would report a browser defect that is not one, so the connect is bounded and retried.
async function connectRetry(wsUrl, tries = 5) {
  let last;
  for (let i = 1; i <= tries; i++) {
    const cdp = connect(wsUrl);
    try {
      await cdp.ready;
      return cdp;
    } catch (e) {
      last = e;
      cdp.close();
      await sleep(100 * i);
    }
  }
  throw new Error(`could not connect to the browser after ${tries} tries: ${last?.message}`);
}

// Boot stages that mean the page will never become ready: it failed, and waiting out the deadline
// would only make a red slower.
const FATAL_BOOT = /window-error|unhandled-rejection|compile-failed|run-error/;

/**
 * Load a file:// page in headless Chrome, wait for its `data-ready` marker, and return its DOM.
 *
 * @returns {Promise<{html: string, ready: boolean, timedOut: boolean, boot: string|null,
 *                    error: string|null, elapsedMs: number}>}
 *   html is always the serialized document, including when the deadline expired, so a caller can
 *   report what was actually on the page instead of nothing.
 */
export async function dumpPageWhenReady(fileUrl, { deadlineMs = 30000, pollMs = 25, quietMs = 250, screenshotPath = null, args = GL_ARGS } = {}) {
  const result = { html: '', ready: false, settled: false, timedOut: false, boot: null, pending: null, error: null, elapsedMs: 0, cleanupError: null, screenshot: null, chromeVersion: null, launchError: null };
  const started = Date.now();
  let launched;
  let cdp;
  try {
    launched = await launchChrome(args);
    cdp = await connectRetry(launched.wsUrl);
    // WHICH BROWSER, ASKED OF THE BROWSER. A dump that produced nothing is worth nothing to the next
    // reader without the version of the thing that produced it, and the version is also how a
    // "worked yesterday" claim gets checked against the runner that failed.
    try { const v = await cdp.send('Browser.getVersion'); result.chromeVersion = v?.product ?? null; } catch { result.chromeVersion = null; }
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Page.navigate', { url: fileUrl }, sessionId);
    // The deadline is the PAGE's budget, so it starts when the page does. Measured from before
    // launchChrome, a cold start spent it before the page had parsed: the ready-and-silent fixture
    // was reported as "did not signal ready: {ready:false,boot:null,error:null}" after 11 s on a
    // loaded runner with a 5 s deadline, which is a page that was never given a chance, not a page
    // that failed. Launching and connecting keep their own bounds (a 15 s endpoint wait and five
    // connect tries), so nothing here can hang for longer than before.
    const pageStarted = Date.now();
    const evaluate = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
      return r?.result?.value;
    };
    // Phase 1: the page's own ready marker, which means the program's entry point returned.
    while (Date.now() - pageStarted < deadlineMs) {
      const state = await evaluate('({ready: document.body.dataset.ready ?? null, boot: document.body.dataset.boot ?? null})');
      result.boot = state?.boot ?? null;
      if (state?.ready === '1') { result.ready = true; break; }
      if (result.boot && FATAL_BOOT.test(result.boot)) break;
      await sleep(pollMs);
    }
    // Phase 2: quiet. Ready means the entry point returned, NOT that nothing is pending: a program
    // that starts a callback keeps writing after the marker, and a dump taken the moment ready
    // appears photographs it mid-flight. That misread produced three wrong conclusions in one
    // evening - a "shortfall", a "page that never printed done", and a host defect that did not
    // exist. So wait until the output box stops changing.
    //
    // The window is time, not content. Matching on "contains done or FAIL" is wrong for exactly the
    // case that prompted this: a guard prints FAIL and four more lines arrive after it, so a content
    // match stops early and calls a working page broken. 250 ms is about fifteen frames at 60 Hz;
    // the longest gap observed between two lines of output was one frame (the image decode landing
    // after the frame callback), so a page that is still working would have to go silent for fifteen
    // frames to be misread as finished.
    if (result.ready) {
      // A page that counts its own outstanding work can say when it is finished, and that beats any
      // window: `data-pending` is 0 only when nothing the program started is still running. Quiescence
      // stays as the condition for pages that do not expose it, and as confirmation for the ones that
      // do - a page that sets 0 and then keeps writing is a page whose counter is wrong, and the quiet
      // window catches that.
      const snapshot = async () => evaluate(
        `(() => { const o = document.getElementById("out"); return { len: (o ? o.textContent.length : -1), pend: (document.body.dataset.pending ?? null), boot: (document.body.dataset.boot ?? "").length }; })()`);
      let last = await snapshot();
      let changedAt = Date.now();
      while (Date.now() - pageStarted < deadlineMs) {
        await sleep(pollMs);
        const now = await snapshot();
        result.pending = now.pend;
        if (now.len !== last.len || now.boot !== last.boot || now.pend !== last.pend) {
          last = now;
          changedAt = Date.now();
          continue;
        }
        if (Date.now() - changedAt < quietMs) continue;
        if (now.pend === null || now.pend === '0') break;
      }
      // Settled means both conditions held: the box went quiet AND, for a page that publishes one,
      // the page said nothing was outstanding. A page that runs out the deadline with data-pending
      // still 1 has told us it is not finished, and reporting that as settled would be the harness
      // trusting its own window over the page's own statement.
      const quietAtEnd = Date.now() - changedAt >= quietMs;
      result.settled = quietAtEnd && (result.pending === null || result.pending === '0');
    }
    result.timedOut = !result.ready;
    // A caller that needs the rendered canvas asks for a screenshot in the same run, after the same
    // wait. A separate fixed-budget run for the picture would be the dump race again, one layer down.
    if (screenshotPath) {
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      if (shot?.data) { writeFileSync(screenshotPath, Buffer.from(shot.data, 'base64')); result.screenshot = screenshotPath; }
      else result.error = 'Page.captureScreenshot returned no data';
    }
    result.html = (await evaluate('document.documentElement.outerHTML')) ?? '';
  } catch (e) {
    result.error = String((e && e.message) || e);
    // A LAUNCH FAILURE AND A PAGE FAILURE ARE NOT THE SAME FACT, and collapsing both into `error`
    // is how a browser that never started reads as a page that misbehaved. The launch keeps its own
    // named outcome here so the precondition below can say which one it was.
    if (e instanceof ChromeLaunchError) {
      result.launchError = { name: e.name, outcome: e.outcome, message: e.message, stderr: e.stderr ?? '', waitedMs: e.waitedMs ?? null };
    }
  } finally {
    cdp?.close();
    if (launched) {
      launched.child.kill('SIGKILL');
      if (launched.child.exitCode === null && launched.child.signalCode === null) {
        await new Promise((resolve) => launched.child.once('exit', resolve));
      }
      // Chrome's renderer and gpu children outlive the parent by a moment and keep writing to the
      // profile, so the first remove can lose a race with them. Retry, and report a profile that
      // survived rather than swallowing it: a harness that leaves browsers and temp directories
      // behind fails later runs on a full disk or a stale lock, far from the cause.
      for (let i = 1; i <= 5; i++) {
        try {
          rmSync(launched.profile, { recursive: true, force: true });
          result.cleanupError = null;
          break;
        } catch (e) {
          result.cleanupError = `${e.code ?? 'error'}: ${(e.message ?? '').split('\n')[0]}`;
          if (i === 5) break;
          await sleep(100 * i);
        }
      }
    }
    result.elapsedMs = Date.now() - started;
  }
  return result;
}

// ---- Does this box have a WebGL context? ------------------------------------------------------
//
// THE CONDITION THIS NAMES, because eleven tests named it as eleven code defects instead. Run
// 50107004851 lane 3 lost ten of thirteen gl_wasm tests and one of three canvas_pixeldiff tests, and
// the message that mattered was inside them: expected a WebGL1 context, got
// "webgl2:denied,webgl:false,experimental-webgl:false". The browser on that runner had no WebGL at
// all. The same lane, on the same tree, forty minutes earlier, ran gl_wasm 13/13 in 129.6 s and
// canvas_pixeldiff 3/3 in 31.7 s. So the red was the box and read as the program.
//
// A suite that needs a context now asks for one first. A denial is one named failure carrying what
// the box looked like at that moment - because "the runner was starved" is a hypothesis until
// something records the load and the process count at the denial.
function boxState() {
  const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return null; } };
  let procs = null;
  try { procs = readdirSync('/proc').filter((e) => /^[0-9]+$/.test(e)).length; } catch { /* not linux */ }
  const mem = /MemAvailable:\s+(\d+) kB/.exec(read('/proc/meminfo') ?? '');
  return `load ${(read('/proc/loadavg') ?? 'unavailable').trim()}, ` +
    `${procs ?? 'unknown'} processes, ` +
    `MemAvailable ${mem ? Math.round(Number(mem[1]) / 1024) + ' MB' : 'unknown'}`;
}

// One canvas per context type: a canvas that has handed out a webgl2 context answers null for every
// other type, so asking the same canvas three times reports two false denials.
const WEBGL_PROBE = `(() => {
  const one = (type) => {
    try {
      const g = document.createElement('canvas').getContext(type);
      return g ? { renderer: String(g.getParameter(g.RENDERER)), vendor: String(g.getParameter(g.VENDOR)) } : null;
    } catch { return null; }
  };
  return JSON.stringify({ webgl2: one('webgl2'), webgl: one('webgl'), experimental: one('experimental-webgl') });
})()`;

/**
 * Ask the browser whether it can hand out a WebGL context, and record what the box looked like.
 *
 * @returns {Promise<{ok: boolean, contexts: object, renderer: string|null, state: string}>}
 */
export async function webglCapability({ args = GL_ARGS } = {}) {
  const launched = await launchChrome(args);
  let cdp;
  try {
    cdp = await connectRetry(launched.wsUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const { result } = await cdp.send('Runtime.evaluate', { expression: WEBGL_PROBE, returnByValue: true }, sessionId);
    const contexts = JSON.parse(result.value);
    const first = contexts.webgl2 ?? contexts.webgl ?? contexts.experimental;
    return { ok: Boolean(first), contexts, renderer: first ? first.renderer : null, state: boxState() };
  } finally {
    try { cdp?.close(); } catch { /* already closed */ }
    try { launched.child.kill('SIGKILL'); } catch { /* already gone */ }
    try { rmSync(launched.profile, { recursive: true, force: true }); } catch { /* the tmpdir reaper gets it */ }
  }
}

/**
 * Throw one named failure when this box cannot hand out a WebGL context.
 *
 * A runner condition is not a failure of the program under test, and a suite that reports it as
 * eleven assertion errors teaches the next reader the wrong thing about the tree.
 */
export async function requireWebGL({ args = GL_ARGS } = {}) {
  const cap = await webglCapability({ args });
  if (cap.ok) return cap;
  const said = (v) => (v ? 'yes' : 'denied');
  throw new Error(
    'this runner has no WebGL: the browser handed out no context ' +
    `(webgl2 ${said(cap.contexts.webgl2)}, webgl ${said(cap.contexts.webgl)}, ` +
    `experimental-webgl ${said(cap.contexts.experimental)}), and the box at that moment was ${cap.state}. ` +
    'A context is what these tests measure pixels through, so this is a condition of the runner and not a ' +
    'failure of the program under test - re-run on a box that has one. Recorded because "the box was ' +
    'starved" is a hypothesis until something writes down the load at the moment of the denial.',
  );
}

// A LAUNCH IS NOT A TEST RESULT, AND IT HAS TO SAY WHICH FAILURE IT WAS.
//
// Two tests used to pick their own debugging port - `20000 + random(0..20000)` - and then poll
// `/json` 100 times at 200 ms before asserting `Chrome started`. That cannot tell "Chrome never
// started" from "Chrome started and the endpoint never answered" from "the endpoint answered and the
// target list was not what I expected", and a random port in a fixed range is a port another job on
// the same runner can be holding. It failed that way in CI on branches whose diff was two workflow
// files, while the next test in the same file reached Chrome on the same runner:
// `tests/backend-wasm-canvas.test.js` in run 50300223181 lane 2.
//
// This hands the port choice to the OS (`--remote-debugging-port=0`), learns the port from Chrome's
// own `DevTools listening on ws://127.0.0.1:PORT/` line, and throws a NAMED error that carries the
// port, how long it waited and Chrome's stderr. A caller that gets this error knows the instrument
// failed, not the page - which is the distinction the old assertion could not make.
export class ChromeLaunchError extends Error {
  constructor(message, { port, waitedMs, exit, stderr } = {}) {
    super(message);
    this.name = 'ChromeLaunchError';
    this.outcome = 'chrome-launch-failed';
    this.port = port ?? null;
    this.waitedMs = waitedMs ?? null;
    this.exit = exit ?? null;
    this.stderr = stderr ?? '';
  }
}

export async function launchChromeOnPort(extraArgs = [], { bin = 'google-chrome', deadlineMs = 20000, spawnFn = spawn } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'ruu-port-'));
  const started = Date.now();
  // THE CALLER MAY OWN THE SPAWN. tests/browser_group.mjs spawns detached and records the process
  // group, and a browser that is not spawned there cannot be torn down by stopBrowser() - so a file
  // that already launches through spawnBrowser() passes it here rather than losing that ownership to
  // get an OS-chosen port. One launcher, two spawn policies, no second port.
  const child = spawnFn(bin, [...extraArgs, '--remote-debugging-port=0', `--user-data-dir=${profile}`],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let exited = null;
  child.on('exit', (code, signal) => { exited = signal ?? code; });
  // A binary that is not there emits 'error', not 'exit'. Unhandled it is an uncaughtException, which
  // reads as a broken test rather than a browser that could not be started - the exact confusion
  // this launcher exists to remove.
  const spawnFailure = new Promise((_, reject) => {
    child.on('error', (e) => reject(new ChromeLaunchError(
      `chrome could not be spawned (${bin}): ${e.message}`, { waitedMs: Date.now() - started, stderr })));
  });
  const reported = await Promise.race([spawnFailure, new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ChromeLaunchError(
      `chrome printed no DevTools endpoint within ${deadlineMs} ms (port was the OS's to choose; exit ${exited})`,
      { waitedMs: Date.now() - started, exit: exited, stderr })), deadlineMs);
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      // The whole url, not only the port: a caller that already has its own careful endpoint
      // resolution (tests/backend-html.test.js does) can use the line as the line instead of
      // re-parsing stderr for it.
      const m = /DevTools listening on (wss?:\/\/\S+)/.exec(stderr);
      if (m) {
        const p = /:(\d+)\//.exec(m[1]);
        clearTimeout(timer);
        resolve({ wsUrl: m[1], port: Number(p ? p[1] : NaN) });
      }
    });
    child.on('exit', () => {
      if (exited === null) return;
      clearTimeout(timer);
      reject(new ChromeLaunchError(
        `chrome exited (${exited}) before its DevTools endpoint was up`, { waitedMs: Date.now() - started, exit: exited, stderr }));
    });
  })]);
  return { child, port: reported.port, wsUrl: reported.wsUrl, profile, stderrTail: () => stderr.slice(-400) };
}

// ---- An empty dump is a precondition, not a verdict -------------------------------------------
//
// Run 50257314102 reported tests/canvas_host.test.js's js variant as "the page produced no output
// (dump 0 bytes, no <pre id="out"> in it); ok lines 0 of 93 expected" - 93 failed assertions about
// the canvas program, on a run where the wasm variant of the same check passed in 8,953 ms. Nothing
// about the program had been observed; the harness had a dump that contained nothing and turned it
// into a product verdict. Same shape as a missing emulator read as a device red.
//
// So the condition has a name and its own class, and it asserts nothing about the program. The line
// a reader sees is the deliverable: it says this is the instrument, names the browser's own state,
// and leaves the failure dump on disk so the next person does not have to reproduce it.
//
// IT IS NARROW ON PURPOSE. It fires only when the page produced NO output at all. A page that
// printed 50 of 93 checks and never signalled ready is a program that did not finish, and that stays
// a product failure with the assertions below it - a precondition that swallowed that case would
// make a red go away by making the gate blind.
export class PageUnavailableError extends Error {
  constructor(message, { outcome, dumpBytes = null, preOutBytes = null, ready = false, elapsedMs = null,
    deadlineMs = null, boot = null, pageError = null, launchError = null, chromeVersion = null,
    launchStderr = '', dumpPath = null } = {}) {
    super(message);
    this.name = 'PageUnavailableError';
    this.outcome = outcome;
    this.dumpBytes = dumpBytes;
    this.preOutBytes = preOutBytes;
    this.ready = ready;
    this.elapsedMs = elapsedMs;
    this.deadlineMs = deadlineMs;
    this.boot = boot;
    this.pageError = pageError;
    this.launchError = launchError;
    this.chromeVersion = chromeVersion;
    this.launchStderr = launchStderr;
    this.dumpPath = dumpPath;
  }
}

/**
 * Assert that the browser produced something to judge, and throw a NAMED PageUnavailableError when
 * it did not. Returns the page unchanged when there is output.
 */
export function requirePageOutput(page, { dumpPath = null, deadlineMs = null, launchStderr = '' } = {}) {
  const html = page?.html ?? '';
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(html);
  const preOutBytes = m ? m[1].length : null;
  if (m && m[1].length > 0) return page; // the program said something; judge it on what it said
  const launchError = page?.launchError ?? null;
  const outcome = launchError ? 'page-never-launched' : 'page-produced-nothing';
  let wrote = null;
  if (dumpPath) {
    try { writeFileSync(dumpPath, html); wrote = dumpPath; } catch (e) { wrote = `could not write ${dumpPath}: ${(e && e.message) || e}`; }
  }
  const stderrTail = launchStderr || launchError?.stderr || '';
  const message =
    `the browser produced nothing, so this is the instrument and not the program under test - ` +
    `no assertion about the program has run: ` +
    `dump ${html.length} bytes, ${m ? 'an empty <pre id="out">' : 'no <pre id="out"> in it'}; ` +
    `the page ${page?.ready ? `signalled ready after ${page.elapsedMs} ms` : `never signalled ready (deadline ${deadlineMs ?? 'unknown'} ms, waited ${page?.elapsedMs ?? 'unknown'} ms)`}` +
    `; boot record ${JSON.stringify(page?.boot ?? null)}` +
    `; page error ${JSON.stringify(page?.error ?? null)}` +
    `; browser version ${page?.chromeVersion ?? 'not reported'}` +
    `; launch ${launchError ? `FAILED (${launchError.outcome}): ${launchError.message}` : 'ok'}` +
    (stderrTail ? `; chrome stderr tail ${JSON.stringify(String(stderrTail).slice(-300))}` : '') +
    `; failure dump ${wrote ?? 'not written'}`;
  throw new PageUnavailableError(message, {
    outcome, dumpBytes: html.length, preOutBytes, ready: !!page?.ready, elapsedMs: page?.elapsedMs ?? null,
    deadlineMs, boot: page?.boot ?? null, pageError: page?.error ?? null, launchError,
    chromeVersion: page?.chromeVersion ?? null, launchStderr: stderrTail, dumpPath: wrote,
  });
}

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

// HOW LONG A COLD CHROME GETS, MEASURED ON THIS BOX RATHER THAN PICKED.
//
// The number used to be 15 s in launchChrome below and 20 s in launchChromeOnPort, both picked, and a
// cold Chrome on a loaded runner exceeds both: run 50058120237 measured a 13.56 s cold start, run
// 50882534590 red on "chrome printed no DevTools endpoint within 15s", and run 51497451216 did the
// same to all twelve subtests of tests/gl.test.js and then held that lane to its 1800 s ceiling. So
// the samples, on the build the runner image ships (Chrome 157.0.8103.78), on a 1-vCPU box, timed
// from spawn to the "DevTools listening on" line being readable:
//
//   idle, 12 spawns: 937 942 948 965 966 990 992 1052 1075 1103 1106 2337 ms
//                    min 937, p50 992, p95 1106, max 2337
//   4 at once, 16 spawns: 2280 2360 2376 2421 3397 3449 3468 3521 3604 3666 3699 3724 4020 4046
//                         4088 4101 ms - min 2280, p50 3604, p95 4088, max 4101
//
// THIS BOX CANNOT REPRODUCE THE RUNNER'S CASE, and saying so is part of the number: even at four
// concurrent spawns on one core the slowest start here is 4.1 s, so the ceiling is set from the
// runner's own record with a margin rather than from these samples. 30 s is 2.2x the slowest cold
// start recorded on the runner, 7x this box's loaded p95, and the number chrome_driver.mjs already
// carried - so the tree has one launch ceiling instead of three (15 / 20 / 30), and
// chrome_driver.mjs now imports this one instead of repeating it. RUU_CHROME_LAUNCH_MS overrides it.
export const CHROME_LAUNCH_MS = Number(process.env.RUU_CHROME_LAUNCH_MS || 30000);

// A BROWSER FAILING TO START IS NOT THE PROGRAM FAILING, so the launch gets a bounded retry - and
// ONLY the launch. A page that fails its own assertions is never retried, because retrying that
// would turn a real defect into a pass on the second try. Two attempts bound a launch at 60 s, where
// one hook failure held a required lane for 1800 s on 24 Dec.
export const CHROME_LAUNCH_ATTEMPTS = Math.max(1, Number(process.env.RUU_CHROME_LAUNCH_ATTEMPTS || 2));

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
// THE THREE WAYS A LAUNCH FAILS ARE NOT THE SAME EVENT, and folding them into one sentence cost two
// required contexts. Named, because a red has to be actionable without reading the log:
//   spawn-failed            the binary is not there, or cannot be executed
//   exited-before-endpoint  the process started and exited before it printed an endpoint
//   no-endpoint             the process started, stayed alive and printed nothing - "exit null"
// The third is what run 51497451216 reported inside a sentence about the page: the browser was up and
// silent, and the message read as if the program under test had failed.
function launchOutcomeText(outcome, { ceilingMs, exit, stderr }) {
  const tail = `stderr: ${JSON.stringify(stderr.slice(-400))}`;
  if (outcome === 'spawn-failed') return `the browser could not be spawned: ${tail}`;
  if (outcome === 'exited-before-endpoint') return `the browser exited (${exit}) before it printed a DevTools endpoint: ${tail}`;
  return `the browser started and printed no DevTools endpoint within ${ceilingMs} ms (exit null: the process was alive and silent): ${tail}`;
}

// KILLING THE CHILD IS NOT ENOUGH. Chrome starts renderer and gpu children, and a shell wrapper in a
// test starts its own; they inherit the stderr pipe, so a killed parent whose children still hold that
// pipe keeps the node process alive. Measured on this change: a failed launch returned at 3.2 s and the
// process exited at 21 s, held by the wrapper's `sleep`. So the browser is spawned as its own process
// group and the GROUP is killed - which is also what makes the launch failure cost the ceiling and
// nothing after it.
function killTree(child) {
  if (!child || !child.pid) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
}

function launchOnce(args, { bin, ceilingMs, attempt, attempts, tailArgs }) {
  return new Promise((resolve, reject) => {
    const profile = mkdtempSync(join(tmpdir(), 'ruu-cdp-'));
    const started = Date.now();
    let stderr = '';
    let exited = null;
    let settled = false;
    let timer;
    const child = spawn(bin, [
      ...args,
      '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      ...tailArgs,
      // stdout is IGNORED, not piped: nothing reads it, and an unread pipe blocks a child that writes
      // more than a buffer to it. Only stderr carries the endpoint line.
    ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    const discard = () => {
      killTree(child);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* the tmpdir reaper gets it */ }
    };
    const fail = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      discard();
      reject(new ChromeLaunchError(
        `${launchOutcomeText(outcome, { ceilingMs, exit: exited, stderr })}. THIS IS THE LAUNCH AND NOT ` +
        'THE PAGE: no assertion about the program under test has run.',
        { waitedMs: Date.now() - started, exit: exited, stderr, launchOutcome: outcome, ceilingMs, attempt, attempts }));
    };
    timer = setTimeout(() => fail('no-endpoint'), ceilingMs);
    child.on('error', (e) => { stderr += String(e.message); fail('spawn-failed'); });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (settled) return;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (!m) return;
      settled = true;
      clearTimeout(timer);
      let port = null;
      try { port = Number(new URL(m[1]).port) || null; } catch { /* the URL is Chrome's own */ }
      resolve({ child, wsUrl: m[1], port, profile, stderr, waitedMs: Date.now() - started });
    });
    child.on('exit', (code, signal) => { exited = signal ?? code; if (!settled) fail('exited-before-endpoint'); });
  });
}

// The retry lives here and nowhere else: it wraps the LAUNCH, so every caller of dumpPageWhenReady and
// webglCapability gets it, and no caller can retry a page result into a pass.
async function launchChrome(args = GL_ARGS, { bin = 'google-chrome', ceilingMs = CHROME_LAUNCH_MS, attempts = CHROME_LAUNCH_ATTEMPTS, tailArgs = ['about:blank'] } = {}) {
  const tried = [];
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const launched = await launchOnce(args, { bin, ceilingMs, attempt, attempts, tailArgs });
      launched.attempts = attempt;
      launched.attemptLog = tried;
      if (attempt > 1) {
        console.error(`chrome launch: attempt ${attempt} of ${attempts} started the browser after ${launched.waitedMs} ms; ${tried.join('; ')}`);
      }
      return launched;
    } catch (e) {
      last = e;
      tried.push(`attempt ${attempt}: ${e.launchOutcome} after ${e.waitedMs} ms`);
      // A missing binary is not a slow start: retrying it only makes the red later.
      if (e.launchOutcome === 'spawn-failed') break;
      if (attempt < attempts) await sleep(250 * attempt);
    }
  }
  last.attempts = tried.length;
  last.attemptLog = tried;
  last.message = `${last.message} [${tried.length} of ${attempts} launch attempts: ${tried.join('; ')}]`;
  throw last;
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
export async function dumpPageWhenReady(fileUrl, { deadlineMs = 30000, pollMs = 25, quietMs = 250, screenshotPath = null, args = GL_ARGS, launchCeilingMs = CHROME_LAUNCH_MS, launchAttempts = CHROME_LAUNCH_ATTEMPTS } = {}) {
  const result = { html: '', ready: false, settled: false, timedOut: false, boot: null, pending: null, error: null, elapsedMs: 0, cleanupError: null, screenshot: null,
    // A LAUNCH FAILURE IS NOT A PAGE RESULT, so a caller can say which happened without matching the
    // message: launchFailed means the browser never came up and nothing about the program ran.
    launchFailed: false, launchOutcome: null, launchAttempts: 0 };
  const started = Date.now();
  let launched;
  let cdp;
  try {
    launched = await launchChrome(args, { ceilingMs: launchCeilingMs, attempts: launchAttempts });
    result.launchAttempts = launched.attempts ?? 0;
    cdp = await connectRetry(launched.wsUrl);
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
    if (e instanceof ChromeLaunchError) {
      result.launchFailed = true;
      result.launchOutcome = e.launchOutcome;
      result.launchAttempts = e.attempts ?? 0;
    }
  } finally {
    cdp?.close();
    if (launched) {
      killTree(launched.child);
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
    killTree(launched.child);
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
  constructor(message, { port, waitedMs, exit, stderr, launchOutcome, ceilingMs, attempt, attempts } = {}) {
    super(message);
    this.name = 'ChromeLaunchError';
    this.outcome = 'chrome-launch-failed';
    // WHICH launch failure, not only that it was one: spawn-failed, exited-before-endpoint or
    // no-endpoint. A caller can branch on this without matching the prose.
    this.launchOutcome = launchOutcome ?? null;
    this.ceilingMs = ceilingMs ?? null;
    this.attempt = attempt ?? null;
    this.attempts = attempts ?? null;
    this.port = port ?? null;
    this.waitedMs = waitedMs ?? null;
    this.exit = exit ?? null;
    this.stderr = stderr ?? '';
  }
}

export async function launchChromeOnPort(extraArgs = [], { bin = 'google-chrome', deadlineMs = CHROME_LAUNCH_MS, attempts = CHROME_LAUNCH_ATTEMPTS } = {}) {
  // SAME CEILING, SAME RETRY, SAME NAMED OUTCOMES AS dumpPageWhenReady. This launcher had its own
  // 20 s, so a fix in one would have left the other reding on the same runner - the reason this now
  // delegates instead of parsing stderr a second time. `tailArgs` is empty because a caller here
  // navigates itself and a spare about:blank target would change the /json list it reads.
  const launched = await launchChrome(extraArgs, { bin, ceilingMs: deadlineMs, attempts, tailArgs: [] });
  return {
    child: launched.child,
    port: launched.port,
    profile: launched.profile,
    attempts: launched.attempts,
    stderrTail: () => launched.stderr.slice(-400),
  };
}

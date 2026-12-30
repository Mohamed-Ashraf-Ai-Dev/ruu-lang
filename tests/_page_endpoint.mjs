// Resolve the page endpoint a probe drives, from the line chrome prints when its socket is bound.
//
// This lives beside the test rather than inside it so the connect budget can be proved without a
// browser: every argument is injected, so a test can hand it a socket that refuses for a second and
// a half and a clock that does not really sleep, and watch which of the two loops survives.
//
// The failure messages are the point of the file. A browser that never came up, a browser that came
// up slower than our patience, and a browser that died are three different states, and the caller
// has to be able to tell them apart from the text alone.

/** The endpoint chrome actually bound, from the URL it printed. */
export function parseDevtoolsUrl(wsUrl) {
  const u = new URL(wsUrl);
  return { wsUrl, scheme: u.protocol.replace(':', ''), host: u.hostname, port: Number(u.port) || (u.protocol === 'wss:' ? 443 : 80) };
}

/** The same, read out of chrome's stderr rather than out of a line already captured. */
export function parseDevtoolsLine(errText) {
  const m = /DevTools listening on (wss?:\/\/[^\s]+)/.exec(errText || '');
  return m ? parseDevtoolsUrl(m[1]) : null;
}

// Resolve the page target to drive, by two paths, and the failure says which one failed:
//  - the endpoint chrome reported on stderr: find or create a page over the browser-level CDP
//    socket, so /json is not needed at all and a dead /json endpoint cannot fail the run;
//  - the /json poll on the port we asked for, with backoff, only when that line never appears.
export async function resolvePageEndpoint({
  getErr, getListen, isDead, pollJson, connectBrowser,
  budgetMs, sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), getExit,
}) {
  const dead = () => !!(isDead && isDead());
  const exitText = () => {
    if (!getExit) return 'an exit nobody recorded';
    const e = getExit() || {};
    const parts = [];
    if (e.exitCode !== null && e.exitCode !== undefined) parts.push(`exit code ${e.exitCode}`);
    if (e.signalCode) parts.push(`signal ${e.signalCode}`);
    return parts.length ? parts.join(', ') : 'an exit nobody recorded';
  };
  const readLine = () => {
    const reported = getListen && getListen();
    return reported ? parseDevtoolsUrl(reported) : parseDevtoolsLine(getErr());
  };
  // Phase 1: wait for the line chrome prints when its socket is bound. It normally lands in about
  // a second; the wait is bounded so a chrome that never prints it still falls through to /json.
  const started = now();
  const lineWaitMs = Math.min(budgetMs, 15000);
  let line = readLine();
  let delay = 100;
  while (!line && !dead() && now() - started < lineWaitMs) {
    await sleepFn(delay);
    delay = Math.min(delay * 1.5, 1000);
    line = readLine();
  }
  if (line) {
    // A BROWSER THAT HAS PRINTED ITS ENDPOINT CAN STILL REFUSE THE SOCKET FOR A WHILE. The port is
    // bound but the listener is not accepting yet, and one refusal is not a browser defect -
    // tests/_chrome_page.mjs:98-113 retries for exactly this reason and says so.
    //
    // The retry is a WALL-CLOCK BUDGET, not a count. It used to be five tries with sleeps of 100,
    // 200, 300 and 400 ms - about one second in total - which is a coin flip weighted by how busy
    // the runner is, and it cost gate runs 50731905397 and 52705760151. Both of those reported
    // "the websocket to it failed 5 times over 5 tries", which reads as a broken browser and was
    // only an impatient one.
    //
    // The launcher is also checked for death on every attempt, which the counted loop never did:
    // a chrome that crashed after printing its line refuses exactly like a busy one, so the old
    // message could not distinguish a dead browser from a slow one.
    const connectBudgetMs = Math.min(Math.max(budgetMs - (now() - started), 250), 20000);
    const connectStarted = now();
    let browser = null, lastErr = null, attempts = 0;
    delay = 100;
    for (;;) {
      attempts++;
      try { browser = await connectBrowser(line.wsUrl); break; } catch (e) { lastErr = e; }
      const waited = now() - connectStarted;
      if (dead()) {
        throw new Error(`chrome reported its DevTools endpoint at ${line.wsUrl} and then exited (${exitText()}) after ${attempts} connect attempt(s) over ${waited}ms: the browser is gone, so this is a dead launcher and not a slow one. Last socket error: ${lastErr && lastErr.message}`);
      }
      if (waited >= connectBudgetMs) break;
      await sleepFn(delay);
      delay = Math.min(Math.round(delay * 1.5), 1000);
    }
    if (!browser) {
      const waited = now() - connectStarted;
      throw new Error(`chrome reported its DevTools endpoint at ${line.wsUrl} and was still running, but the websocket never opened: waited ${waited}ms over ${attempts} connect attempt(s), the whole budget of ${connectBudgetMs}ms. This is a browser that came up slower than our patience or a socket that never accepts - not a dead launcher, which names its exit instead. Last socket error: ${lastErr && lastErr.message}`);
    }
    const infos = ((await browser.send('Target.getTargets')).result || {}).targetInfos || [];
    const page = infos.find((t) => t.type === 'page');
    const created = page ? null : ((await browser.send('Target.createTarget', { url: 'about:blank' })).result || {}).targetId;
    const targetId = page ? page.targetId : created;
    if (!targetId) throw new Error(`chrome reported its DevTools endpoint at ${line.wsUrl} but no page target could be found or created over it`);
    return { pageWsUrl: `${line.scheme}://${line.host}:${line.port}/devtools/page/${targetId}`, via: 'line', browser, attempts, waitedMs: now() - connectStarted };
  }
  if (dead()) throw new Error('chrome exited before it reported a DevTools endpoint, so the /json fallback was never tried');
  // Phase 2: the fallback, for a chrome that never prints the line. It gets whatever budget is
  // left, and at least one attempt, so a failure here always names a poll that really ran.
  let lastFetchErr = '';
  let lastTargets = '';
  const deadline = Math.max(started + budgetMs, now() + 1000);
  delay = 100;
  do {
    if (dead()) throw new Error('chrome exited before it reported a DevTools endpoint, and the /json fallback got no answer');
    try {
      const targets = await pollJson();
      lastTargets = targets.map((t) => t.type).join(',');
      const page = targets.find((t) => t.type === 'page');
      if (page) return { pageWsUrl: page.webSocketDebuggerUrl, via: 'json' };
    } catch (e) { lastFetchErr = String((e && e.cause && e.cause.code) || (e && e.message) || e); }
    await sleepFn(delay);
    delay = Math.min(delay * 1.5, 1000);
  } while (now() < deadline);
  throw new Error(`no "DevTools listening on" line from chrome within ${lineWaitMs}ms, and the /json fallback never returned a page target (last fetch error: ${lastFetchErr || 'none'}, last /json target types: [${lastTargets}])`);
}

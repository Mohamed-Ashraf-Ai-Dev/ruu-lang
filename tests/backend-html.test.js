// RATIO-GAP: it writes an html page and loads it in a browser to prove the SHAPE of the page - the
// module, the boot record, the absence of a server - and reads the text the page printed. No canvas is
// read back, so a ratio-dependent pixel defect is outside what it can see; the canvas paths carry the
// ratio axis in tests/canvas_host.test.js and tests/canvas_sink_pixels.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { spawnBrowser, stopBrowser, removeDir } from './browser_group.mjs';
import * as nc from 'node:crypto';
import { browserCrypto as B, crypto as C } from '../compiler/backend/runtime.js';

// --target=html: one page that runs in a browser. The page is run for real in headless Chrome
// when `google-chrome` (or chromium) is on the box, and that test is skipped otherwise.
const dir = mkdtempSync(join(tmpdir(), 'ruu-html-'));
// Every browser this file launches, so the hook can stop them before the directory goes. Killing
// only the browser process leaves Chrome's children writing into the profile, and the hook would
// then fail the whole file on a directory that is not empty yet.
const browsers = new Set();
test.after(async () => {
  for (const b of browsers) await stopBrowser(b);
  browsers.clear();
  await removeDir(dir);
});
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const SRC = `fn main() -> int32 {
  print("hello from ruu");
  match io::read_line() { Ok(n) => { print("you typed: {n}"); } Err(e) => { print("no input"); } }
  print("args: {os::args().len()}");
  print(crypto::to_hex(crypto::sha256(crypto::utf8("abc"))));
  print("dec {79.93d * 3.0d}");
  io::eprint_line("to stderr");
  match fs::read_text("x.txt") { Ok(t) => { print(t); } Err(e) => { print("fs: {e.code}"); } }
  match crypto::sha512(crypto::utf8("abc")) { _ => { print("unreachable"); } }
  return 3;
}
`;
const WANT_FIRST = ['hello from ruu', 'you typed: Mo', 'args: 3', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'dec 239.790', 'to stderr', 'fs: fs::unsupported'];

function build(name, src) {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [RUU, 'build', f, '--backend=js', '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return join(out, 'program.html');
}

const chromeBin = ['google-chrome', 'chromium', 'chromium-browser'].find((b) => spawnSync('which', [b]).status === 0);

// The endpoint chrome actually bound. Chrome prints "DevTools listening on ws://host:port/..."
// once its socket is up, and that line is the documented contract: a probe that reads it cannot
// race the bind, and it never has to guess a port. The /json poll below stays only as a fallback
// for the case where the line never appears.
function parseDevtoolsUrl(wsUrl) {
  const u = new URL(wsUrl);
  return { wsUrl, scheme: u.protocol.replace(':', ''), host: u.hostname, port: Number(u.port) || (u.protocol === 'wss:' ? 443 : 80) };
}

function parseDevtoolsLine(errText) {
  const m = /DevTools listening on (wss?:\/\/[^\s]+)/.exec(errText || '');
  return m ? parseDevtoolsUrl(m[1]) : null;
}

// One CDP session over a websocket. send() resolves with the reply that carries its id; every
// other message goes to the listeners, which is how the page console is captured.
function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = [];
    let id = 0;
    ws.addEventListener('error', () => reject(new Error(`websocket to ${url} failed`)));
    ws.addEventListener('open', () => {
      ws.addEventListener('message', (m) => {
        const d = JSON.parse(m.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
        for (const l of listeners) l(d);
      });
      resolve({
        send: (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }),
        on: (fn) => listeners.push(fn),
        close: () => { try { ws.close(); } catch { /* already closed */ } },
      });
    });
  });
}

// Resolve the page target to drive, by two paths, and the failure says which one failed:
//  - the endpoint chrome reported on stderr: find or create a page over the browser-level CDP
//    socket, so /json is not needed at all and a dead /json endpoint cannot fail the run;
//  - the /json poll on the port we asked for, with backoff, only when that line never appears.
async function resolvePageEndpoint({ getErr, getListen, isDead, pollJson, connectBrowser, budgetMs, sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const dead = () => !!(isDead && isDead());
  const readLine = () => {
    const reported = getListen && getListen();
    return reported ? parseDevtoolsUrl(reported) : parseDevtoolsLine(getErr());
  };
  // Phase 1: wait for the line chrome prints when its socket is bound. It normally lands in about
  // a second; the wait is bounded so a chrome that never prints it still falls through to /json.
  const started = Date.now();
  const lineWaitMs = Math.min(budgetMs, 15000);
  let line = readLine();
  let delay = 100;
  while (!line && !dead() && Date.now() - started < lineWaitMs) {
    await sleepFn(delay);
    delay = Math.min(delay * 1.5, 1000);
    line = readLine();
  }
  if (line) {
    // A BROWSER THAT HAS PRINTED ITS ENDPOINT CAN STILL REFUSE THE SOCKET FOR A MOMENT. The port is
    // bound but the listener is not accepting yet, and a single refusal is not a browser defect -
    // tests/_chrome_page.mjs:98-113 retries for exactly this reason and says so. This launcher had
    // no retry, and one refused socket cost a gate run (50731905397), where nine of the ten tests in
    // this file passed, including one that also drove Chrome. The count is in the message so that a
    // browser which is genuinely broken does not read as a single failed connect.
    const tries = 5;
    let browser = null, lastErr = null;
    for (let attempt = 1; attempt <= tries && !browser; attempt++) {
      try { browser = await connectBrowser(line.wsUrl); } catch (e) {
        lastErr = e;
        if (attempt < tries) await sleepFn(100 * attempt);
      }
    }
    if (!browser) {
      throw new Error(`chrome reported its DevTools endpoint at ${line.wsUrl} but the websocket to it failed ${tries} times over ${tries} tries, so this is not a single refused socket: ${lastErr && lastErr.message}`);
    }
    const infos = ((await browser.send('Target.getTargets')).result || {}).targetInfos || [];
    const page = infos.find((t) => t.type === 'page');
    const created = page ? null : ((await browser.send('Target.createTarget', { url: 'about:blank' })).result || {}).targetId;
    const targetId = page ? page.targetId : created;
    if (!targetId) throw new Error(`chrome reported its DevTools endpoint at ${line.wsUrl} but no page target could be found or created over it`);
    return { pageWsUrl: `${line.scheme}://${line.host}:${line.port}/devtools/page/${targetId}`, via: 'line', browser };
  }
  if (dead()) throw new Error('chrome exited before it reported a DevTools endpoint, so the /json fallback was never tried');
  // Phase 2: the fallback, for a chrome that never prints the line. It gets whatever budget is
  // left, and at least one attempt, so a failure here always names a poll that really ran.
  let lastFetchErr = '';
  let lastTargets = '';
  const deadline = Math.max(started + budgetMs, Date.now() + 1000);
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
  } while (Date.now() < deadline);
  throw new Error(`no "DevTools listening on" line from chrome within ${lineWaitMs}ms, and the /json fallback never returned a page target (last fetch error: ${lastFetchErr || 'none'}, last /json target types: [${lastTargets}])`);
}

async function drive(file, stdin, args) {
  const port = 9800 + Math.floor(Math.random() * 400);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const launch = () => {
    const chrome = spawnBrowser(chromeBin, ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(dir, 'chr-'))}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    chrome.err = '';
    chrome.raw = '';
    chrome.listenUrl = '';
    chrome.stderr.on('data', (d) => {
      const chunk = String(d);
      chrome.err = (chrome.err + chunk).slice(-4000);
      // Search the whole stderr, not the chunk: chrome's line can arrive split across two reads,
      // and matching a chunk at a time would miss it and silently fall back to the guessed port.
      // The 4000-character tail above is for diagnostics only, so dbus noise cannot hide the line.
      chrome.raw = (chrome.raw + chunk).slice(-200000);
      if (!chrome.listenUrl) {
        const m = /DevTools listening on (wss?:\/\/\S+)/.exec(chrome.raw);
        if (m) chrome.listenUrl = m[1];
      }
    });
    return chrome;
  };
  let chrome;
  let browserSession = null;
  let cdp = null;
  try {
    chrome = launch();
    browsers.add(chrome);
    const found = await resolvePageEndpoint({
      getErr: () => chrome.err,
      getListen: () => chrome.listenUrl,
      isDead: () => chrome.exitCode !== null || chrome.signalCode !== null,
      pollJson: async () => (await fetch(`http://127.0.0.1:${port}/json`)).json(),
      connectBrowser: connectCdp,
      budgetMs: 60000,
      sleepFn: sleep,
    });
    if (process.env.RUU_PROBE_DEBUG) console.error(`html probe: via=${found.via} page=${found.pageWsUrl}`);
    browserSession = found.browser || null;
    const page = found.pageWsUrl;
    cdp = await connectCdp(page);
    const consoleLogBuf = [];
    const send = cdp.send;
    cdp.on((d) => {
      if (d.method === 'Runtime.consoleAPICalled') consoleLogBuf.push(d.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      else if (d.method === 'Runtime.exceptionThrown') consoleLogBuf.push('EXCEPTION: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    });
    await send('Runtime.enable');
    const consoleLog = consoleLogBuf;
    const t0 = Date.now();
    const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
    const diagnostics = (why) => {
      const console_tail = consoleLog.slice(-10).join(' | ') || '<none>';
      throw new Error(`${why} after ${elapsed()} (port ${port}); page console: ${console_tail}; chrome stderr: ${chrome.err.trim().slice(-500) || '<empty>'}`);
    };
    const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.result.value;
    await send('Page.navigate', { url: `file://${file}` });
    // Wait for the page to really be ready: Page.navigate resolves at commit, and an
    // evaluate that lands mid-parse (or in the old document) sees no #run button and the
    // click silently no-ops - the run then never starts and the done-poll times out on an
    // empty page. readyState 'complete' only fires after the deferred module script has
    // attached the click handler.
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) {
      try { ready = await ev("document.readyState === 'complete' && !!document.getElementById('run')") === true; } catch { /* still navigating */ }
      if (!ready) await sleep(200);
    }
    if (!ready) diagnostics('page did not become ready within 30s after navigate');
    await ev(`document.getElementById('stdin').value=${JSON.stringify(stdin)};document.getElementById('args').value=${JSON.stringify(args)};document.getElementById('run').click();1`);
    let done = false;
    for (let i = 0; i < 100 && !done; i++) {
      done = await ev("!!document.getElementById('out') && document.getElementById('out').dataset.done === '1'") === true;
      if (!done) await sleep(200);
    }
    if (!done) diagnostics('page run did not finish within the poll window');
    const res = JSON.parse(await ev("JSON.stringify({out:document.getElementById('out').textContent,status:document.getElementById('status').textContent})"));
    // An empty capture means the page produced nothing: never let it read as a passing diff.
    if (res.out === '' && res.status === '') diagnostics('page produced an empty capture');
        cdp.close();
    return res;
  } finally {
    // Tear the browser down on every path, including the timeout throws above, so a
    // leaked chrome cannot accumulate across tests. once('exit') never fires for a
    // process that already exited, so cap the wait.
    if (cdp) cdp.close();
    if (browserSession) browserSession.close();
    if (!chrome) return;
    await stopBrowser(chrome);
    browsers.delete(chrome);
  }
}

// The two failures seen in CI (runs 47694059026 and 47698672549) had the same signature: chrome
// printed "DevTools listening on ws://127.0.0.1:10080/..." and the probe, polling a port it had
// guessed with a bare /json fetch, never saw a page target for 90s twice. These two cases pin the
// difference: the reported endpoint has to be enough on its own, and when there is no line the
// failure has to name the fallback that was tried instead.
test('the probe drives the page from the endpoint chrome reports, even when /json is unreachable', async () => {
  let polled = 0;
  let connectedTo = '';
  const fakeBrowser = async (url) => {
    connectedTo = url;
    return {
      send: async (method) => method === 'Target.getTargets'
        ? { result: { targetInfos: [{ type: 'page', targetId: 'PAGE1' }] } }
        : { result: { targetId: 'CREATED' } },
      close() {},
    };
  };
  const found = await resolvePageEndpoint({
    getErr: () => '[dbus noise]\nDevTools listening on ws://127.0.0.1:10080/devtools/browser/c98de46d-3063-490c-8e35-936c5f2cf8d5\n[more dbus noise]\n',
    pollJson: async () => { polled++; throw new Error('fetch failed'); },
    connectBrowser: fakeBrowser,
    budgetMs: 500,
    sleepFn: async () => {},
  });
  assert.equal(found.via, 'line');
  assert.equal(connectedTo, 'ws://127.0.0.1:10080/devtools/browser/c98de46d-3063-490c-8e35-936c5f2cf8d5');
  assert.equal(found.pageWsUrl, 'ws://127.0.0.1:10080/devtools/page/PAGE1');
  assert.equal(polled, 0, 'the reported endpoint is used, so the guessed /json poll is not needed at all');
});

test('the probe retries a refused socket, and the failure names how many tries it made', async () => {
  const page = {
    send: async (method) => method === 'Target.getTargets'
      ? { result: { targetInfos: [{ type: 'page', targetId: 'PAGE1' }] } }
      : { result: { targetId: 'CREATED' } },
    close() {},
  };
  // Two refusals, then the socket the browser had already announced.
  let attempts = 0;
  const sleeps = [];
  const found = await resolvePageEndpoint({
    getErr: () => 'DevTools listening on ws://127.0.0.1:10082/devtools/browser/abc\n',
    pollJson: async () => { throw new Error('must not be used'); },
    connectBrowser: async () => { attempts++; if (attempts < 3) throw new Error('websocket refused'); return page; },
    budgetMs: 500,
    sleepFn: async (ms) => { sleeps.push(ms); },
  });
  assert.equal(found.via, 'line');
  assert.equal(attempts, 3, 'the third attempt is the one that connected');
  assert.deepEqual(sleeps, [100, 200], 'the backoff runs between attempts and not after the last one');

  // And when every attempt is refused, the message says so rather than reading like one connect.
  attempts = 0;
  await assert.rejects(
    resolvePageEndpoint({
      getErr: () => 'DevTools listening on ws://127.0.0.1:10083/devtools/browser/def\n',
      pollJson: async () => { throw new Error('must not be used'); },
      connectBrowser: async () => { attempts++; throw new Error('websocket refused'); },
      budgetMs: 500,
      sleepFn: async () => {},
    }),
    (e) => /failed 5 times over 5 tries/.test(e.message) && /websocket refused/.test(e.message),
    'a browser that refuses every attempt has to say how many it made',
  );
  assert.equal(attempts, 5, 'five tries, not one');
});

test('the probe creates a page target when the reported endpoint has none', async () => {
  const found = await resolvePageEndpoint({
    getErr: () => 'DevTools listening on ws://127.0.0.1:10081/devtools/browser/abc\n',
    pollJson: async () => { throw new Error('must not be used'); },
    connectBrowser: async () => ({
      send: async (method) => method === 'Target.getTargets' ? { result: { targetInfos: [] } } : { result: { targetId: 'CREATED' } },
      close() {},
    }),
    budgetMs: 500,
    sleepFn: async () => {},
  });
  assert.equal(found.pageWsUrl, 'ws://127.0.0.1:10081/devtools/page/CREATED');
});

test('the probe names the /json fallback when chrome never reports its endpoint', async () => {
  let polled = 0;
  await assert.rejects(
    resolvePageEndpoint({
      getErr: () => '[dbus noise only, no listening line]\n',
      pollJson: async () => { polled++; throw new Error('fetch failed'); },
      connectBrowser: async () => { throw new Error('the browser socket must not be used without a reported endpoint'); },
      budgetMs: 300,
      sleepFn: async () => {},
    }),
    (e) => /no "DevTools listening on" line/.test(e.message) && /\/json fallback never returned a page target/.test(e.message),
    'the failure has to say which path was tried',
  );
  assert.ok(polled > 0, 'the fallback was actually polled before giving up');
});

test('the /json fallback still finds the page when chrome never reports its endpoint', async () => {
  const found = await resolvePageEndpoint({
    getErr: () => '',
    pollJson: async () => [{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9999/devtools/page/X' }],
    connectBrowser: async () => { throw new Error('must not be used'); },
    budgetMs: 500,
    sleepFn: async () => {},
  });
  assert.equal(found.via, 'json');
  assert.equal(found.pageWsUrl, 'ws://127.0.0.1:9999/devtools/page/X');
});

test('the html build is one self-contained page', () => {
  const html = readFileSync(build('page', SRC), 'utf8');
  assert.match(html, /^<!doctype html>/);
  assert.ok(!/<script[^>]*\ssrc=/.test(html), 'no external script');
  assert.match(html, /setFsRoot\(null\)/, 'no filesystem root is baked into the page');
  assert.equal((html.match(/<\/script>/g) || []).length, 1, 'the embedded text cannot end the script block');
});

test('the page\u2019s splitArgs matches the wasm page: quotes group, unterminated takes the rest', () => {
  const html = readFileSync(build('page', SRC), 'utf8');
  const m = /const splitArgs = \(s\) => \{[\s\S]*?\n\};/ .exec(html);
  assert.ok(m, 'splitArgs found in the page');
  const splitArgs = new Function(`return ${m[0].replace('const splitArgs =', '')}`)();
  assert.deepEqual(splitArgs('a b c'), ['a', 'b', 'c']);
  assert.deepEqual(splitArgs('"a b" \'c d\''), ['a b', 'c d']);
  assert.deepEqual(splitArgs(''), []);
  assert.deepEqual(splitArgs('"" x'), ['', 'x']);
  assert.deepEqual(splitArgs('a"b c"d'), ['ab cd'], 'quotes group in the middle of a word');
  assert.deepEqual(splitArgs('"unterminated rest'), ['unterminated rest']);
});

test('the node build is unchanged: still two files, still runs', () => {
  const f = join(dir, 'n.ruu');
  writeFileSync(f, 'fn main() { print("node ok"); }\n');
  const out = join(dir, 'n');
  assert.equal(spawnSync(process.execPath, [RUU, 'build', f, '--backend=js', `--out=${out}`]).status, 0);
  assert.ok(existsSync(join(out, 'program.mjs')) && existsSync(join(out, 'ruu-runtime.mjs')) && !existsSync(join(out, 'program.html')));
  assert.equal(spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' }).stdout, 'node ok\n');
});

test('the browser crypto matches node byte for byte', () => {
  const sec = (u) => ({ $secret: u });
  const hex = (u) => Buffer.from(u).toString('hex');
  for (const n of [0, 1, 55, 56, 63, 64, 65, 120, 1000]) {
    const d = new Uint8Array(n).map((_, i) => i * 7);
    const k = new Uint8Array((n % 100) + 1).fill(9);
    for (const name of ['crypto::sha256', 'crypto::blake2b']) assert.equal(hex(B[name]([d])), hex(C[name]([d])), `${name} ${n}`);
    assert.equal(hex(B['crypto::hmac_sha256']([sec(k), d])), hex(C['crypto::hmac_sha256']([sec(k), d])), `hmac ${n}`);
    assert.equal(hex(B['crypto::hkdf_sha256']([sec(k), d, d.slice(0, 5), 80]).$secret), hex(C['crypto::hkdf_sha256']([sec(k), d, d.slice(0, 5), 80]).$secret), `hkdf ${n}`);
  }
  assert.equal(nc.createHash('sha256').update('abc').digest('hex'), hex(B['crypto::sha256']([new TextEncoder().encode('abc')])));
});

test('the page runs in headless Chrome: print, stdin, args, exit code, stderr, fs and crypto refusals', { skip: !chromeBin && 'no chrome on this machine' }, async () => {
  const res = await drive(build('run', SRC), 'Mo', 'a "b c" d');
  const lines = res.out.split('\n');
  assert.deepEqual(lines.slice(0, WANT_FIRST.length), WANT_FIRST);
  assert.match(res.out, /runtime error \[crypto\] crypto::unsupported: sha512/);
  assert.equal(res.status, 'exit code 1', 'the sha512 refusal is a runtime error, exit 1');
});

test('the page shows a main Result error and the exit code', { skip: !chromeBin && 'no chrome on this machine' }, async () => {
  const res = await drive(build('err', 'fn main() -> Result<()> {\n  print("start");\n  let x = string::parse_int("zz")?;\n  print("{x}");\n  return core::ok(());\n}\n'), '', '');
  // The COMPILED path's message, unchanged: a built program's StdError carries no site, so the
  // page prints `error: code: message` with no file:line:col. `ruu run` prints the raising site
  // for the same program (see the Err row); the two diverge in text until the runtime struct
  // carries a site. Pinned as bytes, not as a regex, so a change on this path is visible here.
  assert.equal(res.out, 'start\nerror: std::bad_number: "zz" is not an integer\n');
  assert.equal(res.status, 'exit code 1');
});

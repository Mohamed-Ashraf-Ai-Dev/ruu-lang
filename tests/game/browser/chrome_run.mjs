// Manual browser check, not part of the test suite: needs google-chrome. usage: node chrome_run.mjs <page.html> <shot.png> [script.js]
// It opens the page in headless Chrome over the DevTools protocol, runs script.js (mini_play.js sends keyboard, pad and touch input and reports the player position read from the canvas pixels), saves a screenshot and prints the console log.
// usage: node run.mjs <html file> <shot.png> [script.js evaluated after run click]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const require0 = fs.readFileSync(new URL('./probe.js', import.meta.url), 'utf8');
const [file, shot, pre] = process.argv.slice(2);
const port = 9333 + Math.floor(Math.random() * 500);
const ch = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, '--window-size=800,700', '--user-data-dir=/tmp/cdp/prof' + port, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch {} await sleep(200); }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  else if (d.method === 'Runtime.consoleAPICalled') logs.push('console.' + d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
  else if (d.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + JSON.stringify(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  else if (d.method === 'Log.entryAdded') logs.push('log.' + d.params.entry.level + ': ' + d.params.entry.text);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.text; };
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
await send('Page.navigate', { url: 'file://' + file });
await sleep(1500);
console.log('title:', await ev('document.title'));
console.log('canvases before click:', await ev(`document.querySelectorAll('canvas').length`));
console.log('q:', await ev(require0))

await sleep(1500);
if (pre) { const code = fs.readFileSync(pre, 'utf8'); console.log('script:', JSON.stringify(await ev(code))); }
await sleep(1500);
const png = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(shot, Buffer.from(png.result.data, 'base64'));
console.log('status:', await ev(`(document.getElementById('status')||{}).textContent`));
console.log('out:', await ev(`(document.getElementById('out')||{}).textContent`));
console.log('canvases:', await ev(`document.querySelectorAll('canvas').length`));
console.log(logs.join('\n'));
ws.close(); ch.kill();
process.exit(0);

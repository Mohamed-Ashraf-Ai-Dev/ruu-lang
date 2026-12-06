// Runs examples/game/mini_game.ruu (built with --backend=js) in plain node with the real ui, canvas
// and js hosts, a fake canvas that records its calls, a fake clock and a scripted gamepad.
// usage: node mini_harness.mjs <built dir>
// Prints "frame N rect X Y score S" every 30 frames (what the program drew) and "frames F draws D".
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';

const dir = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const imp = (p) => import(pathToFileURL(resolve(here, p)).href);
const { installJsHost } = await imp('../../compiler/backend/js_host.js');
const { installCanvasHost } = await imp('../../compiler/backend/canvas_host.js');
const { installUiHost } = await imp('../../compiler/backend/ui_host.js');

const FRAMES = 480;
const log = [];
let frame = 0, draws = 0, lastRect = null, lastText = '', fillStyles = [];
const ctxBase = {
  fillRect(x, y, w, h) { draws++; if (w === 20 && h === 20) lastRect = [x, y]; },
  fillText(s) { draws++; lastText = s; },
  beginPath() {}, arc() {}, fill() { draws++; },
  set fillStyle(v) { fillStyles.push(v); }, set font(v) {},
};
// any other canvas method (moveTo, arc, ...) is a recorded no-op
const ctx = new Proxy(ctxBase, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
const mkEl = (tag) => ({ tag, style: {}, children: [], appendChild(c) { this.children.push(c); return c; }, getContext: () => ctx, clientWidth: 800 });
const ui = mkEl('div');
const doc = { createElement: mkEl, getElementById: (id) => (id === 'ui' ? ui : null) };

// the scripted input of mini_game_headless.ruu: 0.83 raw is 0.8 after the 0.15 deadzone is removed and rescaled
const sx = (f) => (f < 150 ? 0.83 : f < 300 ? -0.83 : 0.0);
const sj = (f) => f % 90 === 45;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [{ connected: true, id: 'stub pad', mapping: 'standard', axes: [sx(frame), 0], buttons: [{ pressed: sj(frame), value: sj(frame) ? 1 : 0 }] }] } });
let cb = null, raf = 0;
globalThis.requestAnimationFrame = (f) => { cb = f; return ++raf; };
globalThis.cancelAnimationFrame = () => {};

const host = { stdin: '', args: [], env: {}, out: (s) => log.push(String(s).replace(/\n$/, '')), err: (s) => log.push('ERR ' + String(s).replace(/\n$/, '')), exit: (c) => log.push('exit ' + c) };
installUiHost(host, doc);
installCanvasHost(host, doc);
installJsHost(host, doc);
globalThis.ruuHost = host;
await import(pathToFileURL(join(resolve(dir), 'program.mjs')).href);
await new Promise((r) => setTimeout(r, 5));
// the fake clock: frame f arrives at f * 1000/60 ms; the script is indexed by frame, as in the headless run
for (frame = 1; frame <= FRAMES; frame++) {
  const f = cb; cb = null;
  if (!f) { log.push(`no frame callback at frame ${frame}`); break; }
  // STALL_AT=n, STALL_MS=m: from frame n on, the clock jumps m ms ahead (a tab that was in the background)
  const stall = process.env.STALL_AT && frame >= +process.env.STALL_AT ? +(process.env.STALL_MS || 0) : 0;
  f(frame * (1000 / 60) + stall);
  if ((process.env.EVERY === '1' || frame % 30 === 0) && lastRect) log.push(`frame ${frame} rect ${lastRect[0].toFixed(3)} ${lastRect[1].toFixed(3)} ${lastText}`);
}
log.push(`frames ${frame - 1} draws ${draws} pending ${cb ? 'yes' : 'no'} canvases ${ui.children.length}`);
process.stdout.write(log.join('\n') + '\n');

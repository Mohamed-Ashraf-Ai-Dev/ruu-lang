// Runs a program built with --backend=js in plain node with the real `js` host (installJsHost)
// and stub browser objects, and prints one ordered log of program output and stub calls.
// usage: node jshost_harness.mjs <built dir> <stub: audio|gamepad|none>
import { pathToFileURL } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir, stub] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const { installJsHost } = await import(pathToFileURL(resolve(here, '../../compiler/backend/js_host.js')).href);
const log = [];
const L = (s) => log.push(s);
const fmt = (v) => (typeof v === 'number' ? String(Math.round(v * 1e9) / 1e9) : JSON.stringify(v));

class Param {
  constructor(name, v) { this.name = name; this._v = v; }
  get value() { return this._v; }
  set value(x) { this._v = x; L(`  set ${this.name}.value ${fmt(x)}`); }
  setValueAtTime(v, t) { L(`  ${this.name}.setValueAtTime ${fmt(v)} ${fmt(t)}`); return this; }
  linearRampToValueAtTime(v, t) { L(`  ${this.name}.linearRamp ${fmt(v)} ${fmt(t)}`); return this; }
}
let ids = 0;
class Node {
  constructor(kind) { this.kind = kind + (++ids); }
  connect(o) { L(`  connect ${this.kind} -> ${o.kind}`); return o; }
  disconnect() { L(`  disconnect ${this.kind}`); }
}
class StubAudioContext {
  constructor() { this._ct = 10; this.state = 'suspended'; this.destination = new Node('destination'); L('  new AudioContext'); }
  // STUB_FROZEN=1: a suspended context keeps currentTime at 0 until resume() (as a browser does)
  get currentTime() { return process.env.STUB_FROZEN === '1' && this.state !== 'running' ? 0 : this._ct; }
  createGain() { const n = new Node('gain'); n.gain = new Param(n.kind + '.gain', 1); L('  createGain'); return n; }
  createOscillator() {
    const n = new Node('osc'); n.frequency = new Param(n.kind + '.frequency', 440); n._type = 'sine';
    Object.defineProperty(n, 'type', { get() { return this._type; }, set(v) { this._type = v; L(`  set ${this.kind}.type ${v}`); } });
    n.start = (t) => L(`  ${n.kind}.start ${fmt(t)}`);
    n.stop = (t) => { L(`  ${n.kind}.stop ${fmt(t)}`); setTimeout(() => { L(`  ${n.kind}.ended`); if (n.onended) n.onended(); }, 1); };
    L('  createOscillator'); return n;
  }
  resume() { this.state = 'running'; L('  resume'); return Promise.resolve(); }
  close() { this.state = 'closed'; L('  close'); return Promise.resolve(); }
}
if (stub === 'audio') globalThis.AudioContext = StubAudioContext;
if (stub === 'gamepad') {
  const pads = JSON.parse(process.env.STUB_PADS || '[]');
  // JSON cannot carry NaN or infinity: the strings "NaN", "Infinity" and "-Infinity" stand for them.
  const num = (v) => (v === 'NaN' ? NaN : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v);
  const conv = (p) => (p === null ? null : { ...p, axes: (p.axes || []).map(num), buttons: (p.buttons || []).map((b) => ({ pressed: b.pressed, value: num(b.value) })) });
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads.map(conv) }, configurable: true });
}
const host = { stdin: '', args: [], env: {}, out: (s) => log.push(String(s).replace(/\n$/, '')), err: (s) => log.push('ERR ' + String(s).replace(/\n$/, '')), exit: (c) => log.push('exit ' + c) };
installJsHost(host, undefined);
globalThis.ruuHost = host;
await import(pathToFileURL(join(resolve(dir), 'program.mjs')).href);
await new Promise((r) => setTimeout(r, 20));
process.stdout.write(log.join('\n') + '\n');

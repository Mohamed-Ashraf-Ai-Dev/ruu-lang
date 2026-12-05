// web_dispose and AudioContexts: a page Restart must close every context the old run left open,
// including one the program built itself with webaudio::create() (it reads AudioContext off
// js::global(), which in a page is the same window this install wraps). Without that, the old
// run's context outlives the Restart and its scheduled tones keep sounding over the new run.
// Each context is closed exactly once, so a second dispose, or a program that already called
// webaudio::close, cannot throw. Pure node with stubs; no browser needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installWebHost } from '../compiler/backend/web_host.js';

const makeNode = (tag) => {
  const listeners = [];
  return {
    tag,
    addEventListener: (name, fn) => listeners.push([name, fn]),
    removeEventListener: (name, fn) => {
      const i = listeners.findIndex(([n, f]) => n === name && f === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    $listeners: listeners,
    dispatch: (name, ev) => listeners.filter(([n]) => n === name).forEach(([, f]) => f(ev ?? {})),
  };
};

// The AudioContext stub models the two things the fix depends on: `state` says whether the
// context is still open, and close() counts its calls so a double close is visible.
const makeAudioContext = () => class AudioContextStub {
  constructor() { this.state = 'running'; this.closes = 0; this.destination = makeNode('destination'); }
  createOscillator() { return { frequency: {}, connect() {}, start() {}, stop() {} }; }
  createGain() { return { gain: {}, connect() {} }; }
  close() { this.closes++; this.state = 'closed'; return Promise.resolve(); }
};

const makeWorld = () => {
  const ui = makeNode('ui');
  const doc = makeNode('document');
  doc.getElementById = (id) => (id === 'ui' ? ui : null);
  doc.body = makeNode('body');
  doc.head = makeNode('head');
  doc.createElement = (t) => makeNode(t);
  doc.createTextNode = (t) => ({ nodeType: 3, nodeValue: t });
  const timers = new Map(); let nextT = 1;
  const win = makeNode('window');
  win.setTimeout = (fn, ms) => { const id = nextT++; timers.set(id, ['t', fn]); return id; };
  win.setInterval = (fn, ms) => { const id = nextT++; timers.set(id, ['i', fn]); return id; };
  win.requestAnimationFrame = (fn) => { const id = nextT++; timers.set(id, ['r', fn]); return id; };
  win.clearTimeout = (id) => timers.delete(id);
  win.clearInterval = (id) => timers.delete(id);
  win.cancelAnimationFrame = (id) => timers.delete(id);
  win.$fire = () => { const fns = [...timers.values()].map(([, f]) => f); timers.clear(); fns.forEach((f) => f(0)); };
  win.$pending = () => timers.size;
  win.matchMedia = (q) => { const m = makeNode('mq:' + q); m.matches = false; return m; };
  win.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe() {} disconnect() {} };
  win.IntersectionObserver = win.ResizeObserver;
  win.MutationObserver = win.ResizeObserver;
  win.performance = { now: () => 0 };
  win.console = console;
  win.AudioContext = makeAudioContext();
  const errors = [];
  const host = { err: (s) => errors.push(s), $errors: errors };
  return { ui, doc, win, host };
};

test('web_dispose closes an AudioContext the program built with webaudio::create()', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  // What webaudio::create() does: js::global().get("AudioContext") and construct it. js::global()
  // in a page is the window, so this is the same constructor the program reaches.
  const ctx = new win.AudioContext();
  assert.equal(ctx.closes, 0);
  host.web_dispose();
  assert.equal(ctx.closes, 1, 'the Restart must close the old run\'s context');
  assert.equal(ctx.state, 'closed');
});

test('a second dispose closes nothing again and does not throw', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  const ctx = new win.AudioContext();
  host.web_dispose();
  host.web_dispose();
  assert.equal(ctx.closes, 1, 'exactly once, even across two disposes');
});

test('a context the program closed itself is not closed a second time', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  const ctx = new win.AudioContext();
  ctx.close(); // webaudio::close
  host.web_dispose();
  assert.equal(ctx.closes, 1, 'the program\'s own close is the only one');
});

test('the host\'s own tone context is closed once, and a fresh install tracks new contexts', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  assert.equal(host.web_tone(440, 100, 0.2), true);
  const first = win.$ruuAudioCtxs[0];
  host.web_dispose();
  assert.equal(first.closes, 1);
  const host2 = { err: () => {} };
  installWebHost(host2, doc, win);
  const ctx = new win.AudioContext();
  host2.web_dispose();
  assert.equal(ctx.closes, 1, 'the second run\'s context is closed by its own dispose');
  assert.equal(first.closes, 1, 'the first run\'s context is not touched again');
});

test('a second install does not wrap the constructor twice, so nothing is tracked twice', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  installWebHost({ err: () => {} }, doc, win);
  const ctx = new win.AudioContext();
  assert.equal(win.$ruuAudioCtxs.length, 1, 'one context, one entry');
  host.web_dispose();
  assert.equal(ctx.closes, 1);
});

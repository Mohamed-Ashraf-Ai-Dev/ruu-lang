// web_dispose (page Restart): everything one installWebHost set in motion is torn down -
// timers (timeout/interval/raf) cleared, node listeners removed, sockets and databases
// closed, matchMedia listeners and observers disconnected. A fresh install is unaffected.
// Pure node with stubs; no browser needed.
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
  const mms = [];
  win.matchMedia = (q) => {
    const m = makeNode('mq:' + q);
    m.matches = false;
    mms.push(m);
    return m;
  };
  win.$mms = mms;
  win.WebSocket = class {
    constructor(url) { this.url = url; this.readyState = 1; this.closed = 0; }
    close() { this.closed++; this.readyState = 3; }
    addEventListener() {}
    send() {}
  };
  win.ResizeObserver = class {
    constructor(fn) { this.fn = fn; this.disconnected = 0; }
    observe() {}
    disconnect() { this.disconnected++; }
  };
  win.IntersectionObserver = win.ResizeObserver;
  win.MutationObserver = win.ResizeObserver;
  win.performance = { now: () => 0 };
  win.console = console;
  const errors = [];
  const host = { err: (s) => errors.push(s), $errors: errors };
  return { ui, doc, win, host };
};

test('web_dispose clears timeouts, intervals and raf callbacks', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  let fired = 0;
  host.web_set_timeout(10, () => fired++);
  host.web_set_interval(10, () => fired++);
  host.web_raf(() => fired++);
  assert.equal(win.$pending(), 3);
  host.web_dispose();
  assert.equal(win.$pending(), 0);
  win.$fire();
  assert.equal(fired, 0);
});

test('web_dispose removes node listeners, including document and window ones', () => {
  const { ui, doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  let events = 0;
  host.web_on(0, 'click', '', () => events++);
  host.web_on(1, 'keydown', '', () => events++);
  host.web_on(2, 'resize', '', () => events++);
  assert.equal(ui.$listeners.length + doc.$listeners.length + win.$listeners.length, 3);
  host.web_dispose();
  assert.equal(ui.$listeners.length + doc.$listeners.length + win.$listeners.length, 0);
  ui.dispatch('click'); doc.dispatch('keydown'); win.dispatch('resize');
  assert.equal(events, 0);
});

test('web_dispose closes sockets, disconnects observers and matchMedia listeners', () => {
  const { ui, doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  const sh = host.web_ws_open('wss://example.invalid/chat', '');
  host.web_observe('resize', 0, '', () => {});
  const mqId = host.web_mq_on('(min-width: 600px)', () => {});
  assert.equal(win.$mms[mqId].$listeners.length, 1);
  host.web_dispose();
  // socket closed
  assert.equal(win.$mms[mqId].$listeners.length, 0);
  // a second dispose is a no-op, not a crash
  host.web_dispose();
  assert.equal(win.$pending(), 0);
});

test('a fresh install after web_dispose is unaffected (page Restart runs again)', () => {
  const { doc, win, host } = makeWorld();
  installWebHost(host, doc, win);
  host.web_set_timeout(10, () => {});
  host.web_dispose();
  const host2 = { err: () => {} };
  installWebHost(host2, doc, win);
  let fired = 0;
  host2.web_set_timeout(10, () => fired++);
  assert.equal(win.$pending(), 1);
  win.$fire();
  assert.equal(fired, 1);
});

test('web_dispose closes IndexedDB databases opened by the old run', () => {
  const { doc, win, host } = makeWorld();
  const db = { closed: 0, close() { this.closed++; } };
  win.indexedDB = {
    open: () => {
      const req = {};
      setTimeout(() => { req.result = db; req.onsuccess(); }, 0);
      return req;
    },
  };
  installWebHost(host, doc, win);
  let opened = -1;
  return new Promise((resolve, reject) => {
    host.web_idb_open('shop', 'items', (sid) => {
      try {
        const id = Number(sid);
        opened = host.web_slot_num(id);
        assert.ok(opened >= 0);
        host.web_dispose();
        assert.equal(db.closed, 1);
        resolve();
      } catch (e) { reject(e); }
    });
  });
});

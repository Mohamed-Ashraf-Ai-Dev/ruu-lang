// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A very small DOM for prerendering in node: enough for the ui library's host (elements, text
// nodes, attributes, styles, the head) and a serializer. It has no layout and runs no events.
import { SelectorError, matches as selMatches, queryAll as selQueryAll, closest as selClosest } from './selector.js';
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;');

class TextNode {
  constructor(data) { this.nodeType = 3; this.data = String(data); this.parentNode = null; this.childNodes = []; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get textContent() { return this.data; }
  get nodeValue() { return this.data; }
}

// A DocumentFragment: appending it moves its children, like in the browser.
class Fragment {
  constructor() { this.nodeType = 11; this.childNodes = []; this.parentNode = null; }
  appendChild(c) {
    if (c.nodeType === 11) { for (const n of [...c.childNodes]) this.appendChild(n); return c; }
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this; this.childNodes.push(c); return c;
  }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) { this.childNodes.splice(i, 1); c.parentNode = null; }
    return c;
  }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}

// ---- a small HTML parser ----
// Enough of HTML for web::set_html / set_html_unsafe / innerHTML while prerendering (the web
// host's sanitizer runs its input through DOMParser, which node does not have). Tags,
// attributes (quoted, unquoted, bare), comments, doctype, raw-text elements (script/style/
// title/textarea), character references, void elements, self-closing tags, auto-closing at the
// end, and the everyday implied end tags (li, p before a block, dd/dt, option/optgroup,
// tr/td/th and the table section tags). An unmatched close tag is ignored, like in a browser.
// The sanitizer's allow-list still decides what survives into the page.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decodeEntities = (s) => s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);?/g, (m, name) => {
  if (name[0] === '#') {
    const n = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  }
  const v = ENTITIES[name.toLowerCase()];
  return v === undefined ? m : v;
});
const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea']);
const P_CLOSERS = new Set('address article aside blockquote div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul'.split(' '));
const impliedClose = (open, next) => {
  if (next === 'li') return open === 'li';
  if (next === 'dd' || next === 'dt') return open === 'dd' || open === 'dt';
  if (next === 'option') return open === 'option';
  if (next === 'optgroup') return open === 'option' || open === 'optgroup';
  if (next === 'tr') return open === 'tr' || open === 'td' || open === 'th';
  if (next === 'td' || next === 'th') return open === 'td' || open === 'th';
  if (next === 'tbody' || next === 'thead' || next === 'tfoot') return ['tbody', 'thead', 'tfoot', 'tr', 'td', 'th'].includes(open);
  return P_CLOSERS.has(next) && open === 'p';
};
// Parses html into the childNodes of `container` (an Element or Fragment), using `mk` to create
// nodes (so ownerDocument is right). Returns container.
export function parseInto(container, html, mk) {
  const s = String(html);
  const stack = [container];
  const top = () => stack[stack.length - 1];
  let i = 0;
  while (i < s.length) {
    if (s[i] !== '<') {
      const next = s.indexOf('<', i);
      const text = s.slice(i, next < 0 ? s.length : next);
      if (text) top().appendChild(mk.text(decodeEntities(text)));
      i = next < 0 ? s.length : next;
      continue;
    }
    if (s.startsWith('<!--', i)) { const end = s.indexOf('-->', i + 4); i = end < 0 ? s.length : end + 3; continue; }
    if (s.startsWith('<!', i) || s.startsWith('<?', i)) { const end = s.indexOf('>', i + 2); i = end < 0 ? s.length : end + 1; continue; }
    const m = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)/.exec(s.slice(i));
    if (!m) { top().appendChild(mk.text('<')); i++; continue; } // a lone "<" is text
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    i += m[0].length;
    if (closing) {
      const end = s.indexOf('>', i); i = end < 0 ? s.length : end + 1;
      // Close the nearest matching open element; ignore the tag when there is none.
      for (let d = stack.length - 1; d > 0; d--) {
        if (stack[d].localName === tag) { stack.length = d; break; }
      }
      continue;
    }
    // attributes
    const attrs = [];
    let selfClose = false;
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (i >= s.length) break;
      if (s[i] === '>') { i++; break; }
      if (s[i] === '/' && s[i + 1] === '>') { i += 2; selfClose = true; break; }
      const am = /^([^\s="'/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/.exec(s.slice(i));
      if (!am) { i++; continue; }
      i += am[0].length;
      attrs.push([am[1].toLowerCase(), decodeEntities(am[2] ?? am[3] ?? am[4] ?? '')]);
    }
    while (stack.length > 1 && impliedClose(top().localName, tag)) stack.pop();
    const e = mk.element(tag);
    for (const [k, v] of attrs) e.setAttribute(k, v);
    top().appendChild(e);
    if (selfClose || VOID.has(tag)) continue;
    if (RAW_TEXT.has(tag)) {
      const close = s.toLowerCase().indexOf('</' + tag, i);
      const text = close < 0 ? s.slice(i) : s.slice(i, close);
      if (text) e.appendChild(mk.text(text)); // raw: no entity decoding, like the browser
      i = close < 0 ? s.length : close;
      continue;
    }
    stack.push(e);
  }
  return container;
}

class Element {
  constructor(tag) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.props = {};
    const styles = new Map();
    this.styles = styles;
    // style.maxWidth = '100%' and style.setProperty('max-width', ...) both land in the map, like
    // CSSStyleDeclaration: direct property writes map camelCase to kebab-case.
    const kebabProp = (k) => String(k).replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
    this.style = new Proxy({}, {
      get: (t, k) => {
        if (k === 'setProperty') return (p, v) => { styles.set(String(p), String(v)); };
        if (k === 'removeProperty') return (p) => { styles.delete(String(p)); };
        if (k === 'getPropertyValue') return (p) => styles.get(String(p)) ?? '';
        return styles.get(kebabProp(k)) ?? '';
      },
      set: (t, k, v) => { styles.set(kebabProp(k), String(v)); return true; },
      deleteProperty: (t, k) => { styles.delete(kebabProp(k)); return true; },
    });
    const self = this;
    const classes = () => (self.attrs.get('class') ?? '').split(/\s+/).filter(Boolean);
    const setClasses = (l) => { if (l.length) self.attrs.set('class', l.join(' ')); else self.attrs.delete('class'); };
    this.classList = {
      add: (c) => { const l = classes(); if (!l.includes(c)) { l.push(c); setClasses(l); } },
      remove: (c) => setClasses(classes().filter((x) => x !== c)),
      contains: (c) => classes().includes(c),
      toggle: (c, force) => {
        const has = classes().includes(c);
        const want = force === undefined ? !has : !!force;
        if (want && !has) setClasses([...classes(), c]);
        if (!want && has) setClasses(classes().filter((x) => x !== c));
        return want;
      },
    };
  }
  // The element-only views of childNodes that web_children / first_child / next_sibling read.
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] ?? null; }
  get nextElementSibling() { const l = this.parentNode ? this.parentNode.children : []; return l[l.indexOf(this) + 1] ?? null; }
  get previousElementSibling() { const l = this.parentNode ? this.parentNode.children : []; const i = l.indexOf(this); return i > 0 ? l[i - 1] : null; }
  appendChild(c) {
    if (c.nodeType === 11) { for (const n of [...c.childNodes]) this.appendChild(n); return c; } // fragment: move children
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this; this.childNodes.push(c); return c;
  }
  insertBefore(c, ref) {
    if (ref === null || ref === undefined) return this.appendChild(c);
    if (c.nodeType === 11) { for (const n of [...c.childNodes]) this.insertBefore(n, ref); return c; }
    const i = this.childNodes.indexOf(ref);
    if (i < 0) throw new Error('insertBefore: reference node is not a child');
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this; this.childNodes.splice(i, 0, c); return c;
  }
  prepend(c) { return this.insertBefore(c, this.childNodes[0] ?? null); }
  replaceWith(c) {
    if (!this.parentNode) return;
    const p = this.parentNode;
    p.insertBefore(c, this);
    p.removeChild(this);
  }
  cloneNode(deep) {
    const c = new Element(this.localName);
    if (this.ownerDocument) c.ownerDocument = this.ownerDocument;
    for (const [k, v] of this.attrs) c.attrs.set(k, v);
    for (const [k, v] of this.styles) c.styles.set(k, v);
    Object.assign(c.props, this.props);
    if (deep) for (const n of this.childNodes) c.appendChild(n.nodeType === 3 ? new TextNode(n.data) : n.cloneNode(true));
    return c;
  }
  // data-* attributes, with the browser's camelCase <-> data-kebab-case key mapping.
  get dataset() {
    const attrs = this.attrs;
    const kebab = (k) => k.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
    return new Proxy({}, {
      get: (t, k) => { const v = attrs.get('data-' + kebab(String(k))); return v === undefined ? undefined : v; },
      set: (t, k, v) => { attrs.set('data-' + kebab(String(k)), String(v)); return true; },
      deleteProperty: (t, k) => { attrs.delete('data-' + kebab(String(k))); return true; },
    });
  }
  removeChild(c) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) { this.childNodes.splice(i, 1); c.parentNode = null; }
    return c;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  // innerHTML: set parses with the small parser above (what web::set_html* ends up doing while
  // prerendering), get serializes the children.
  set innerHTML(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    parseInto(this, v, { text: (d) => new TextNode(d), element: (t) => new Element(t) });
  }
  get innerHTML() { return this.childNodes.map((c) => serialize(c)).join(''); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }
  addEventListener() {}
  removeEventListener() {}
  focus() {}
  click() {}
  // A canvas only paints at runtime; while prerendering the 2d context is the no-op one below so
  // layout and setup code can run. Other context kinds are absent (gl_create returns 0 there).
  getContext(kind) {
    if (this.localName !== 'canvas' || kind !== '2d') return null;
    if (!this.$fakeCtx) this.$fakeCtx = fake2dContext(this);
    return this.$fakeCtx;
  }
  toDataURL() { return 'data:,'; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(s) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (s !== '') this.appendChild(new TextNode(s));
  }
  get id() { return this.attrs.get('id') ?? ''; }
  // What the sanitizer walks: an array of {name, value}.
  get attributes() { return [...this.attrs.entries()].map(([name, value]) => ({ name, value })); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get value() { return this.props.value ?? ''; }
  set value(v) { this.props.value = String(v); }
  // A canvas reflects width/height to content attributes (default 300x150), like the browser;
  // on any other element they are plain expando properties.
  // There is no layout while prerendering, so a rect is zeros and scrolling is nothing - not an
  // exception. A program that positions from a rect computes it again at the real viewport; one that
  // bakes the zero is wrong either way, but a build must not fail on a question the browser answers
  // later (qaema's field placement was the first caller to hit this).
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  getClientRects() { return []; }
  scrollIntoView() {}
  get width() { return this.localName === 'canvas' ? Number(this.attrs.get('width') ?? 300) : this.props.width; }
  set width(v) { if (this.localName === 'canvas') this.attrs.set('width', String(Math.max(0, v | 0))); else this.props.width = v; }
  get height() { return this.localName === 'canvas' ? Number(this.attrs.get('height') ?? 150) : this.props.height; }
  set height(v) { if (this.localName === 'canvas') this.attrs.set('height', String(Math.max(0, v | 0))); else this.props.height = v; }
  // Selectors: the engine is compiler/site/selector.js. A selector it does not support throws a
  // SelectorError and is also recorded on the document, so the prerender fails the route
  // instead of shipping a page that stopped half way.
  $sel(f) {
    try { return f(); } catch (e) {
      if (e instanceof SelectorError) (this.ownerDocument?.selectorErrors ?? fallbackErrors).push(e.message);
      throw e;
    }
  }
  matches(sel) { return this.$sel(() => selMatches(this, sel)); }
  closest(sel) { return this.$sel(() => selClosest(this, sel)); }
  querySelectorAll(sel) { return this.$sel(() => selQueryAll(this, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  get checked() { return !!this.props.checked; }
  set checked(v) { this.props.checked = !!v; }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(v) { if (v) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); }
}

const fallbackErrors = [];
const findById = (n, id) => {
  for (const c of n.childNodes) {
    if (c.nodeType !== 1) continue;
    if (c.attrs.get('id') === id) return c;
    const r = findById(c, id);
    if (r) return r;
  }
  return null;
};

function open(e, selectValue) {
  const a = new Map(e.attrs);
  if (e.localName === 'input' && e.props.value !== undefined && a.get('type') !== 'checkbox') a.set('value', e.props.value);
  if (e.props.checked) a.set('checked', '');
  if (e.localName === 'option' && selectValue !== undefined && a.get('value') === selectValue) a.set('selected', '');
  if (e.styles.size) a.set('style', [...e.styles].map(([k, v]) => `${k}:${v}`).join(';'));
  let s = '<' + e.localName;
  for (const [k, v] of a) s += v === '' && ['checked', 'selected', 'disabled', 'data-ruu'].includes(k) ? ` ${k}` : ` ${k}="${escAttr(v)}"`;
  return s + '>';
}

export function serialize(n, selectValue) {
  if (n.nodeType === 3) return esc(n.data);
  let out = open(n, selectValue);
  if (VOID.has(n.localName)) return out;
  if (n.localName === 'textarea' && n.props.value !== undefined) out += esc(n.props.value);
  const sv = n.localName === 'select' ? n.props.value : selectValue;
  const raw = n.localName === 'style' || n.localName === 'script';
  for (const c of n.childNodes) out += raw && c.nodeType === 3 ? c.data : serialize(c, sv);
  return out + `</${n.localName}>`;
}

let timerId = 0;
export function makeDocument({ url = 'http://localhost/', baseHref = '/' } = {}) {
  const doc = {
    nodeType: 9,
    createElement: (t) => { const e = new Element(t); e.ownerDocument = doc; return e; },
    // Namespaces make no difference to the prerender snapshot; the tag is what serializes.
    createElementNS: (ns, t) => { const e = new Element(t); e.ownerDocument = doc; return e; },
    selectorErrors: [],
    createTextNode: (s) => new TextNode(s),
    createDocumentFragment: () => new Fragment(),
    head: new Element('head'),
    body: new Element('body'),
    title: '',
    baseURI: new URL(baseHref, url).href,
  };
  doc.head.ownerDocument = doc; doc.body.ownerDocument = doc;
  const ui = new Element('div');
  ui.ownerDocument = doc;
  ui.setAttribute('id', 'ui');
  doc.body.appendChild(ui);
  doc.getElementById = (id) => findById(doc.body, id);
  // The whole document (head, then body), like the browser; the ui area is inside the body.
  doc.querySelectorAll = (sel) => { try { return selQueryAll([doc.head, doc.body], sel); } catch (e) { if (e instanceof SelectorError) doc.selectorErrors.push(e.message); throw e; } };
  doc.querySelector = (sel) => doc.querySelectorAll(sel)[0] ?? null;
  doc.addEventListener = () => {};
  doc.removeEventListener = () => {};
  doc.ui = ui;
  const loc = new URL(url);
  doc.win = {
    location: { href: loc.href, pathname: loc.pathname, search: loc.search, hash: loc.hash, protocol: loc.protocol },
    history: { pushState() {}, replaceState() {}, back() {}, go() {}, length: 1 },
    localStorage: (() => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; })(),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    // Prerendering never gets a network answer: pages show their "loading" state.
    fetch: () => new Promise(() => {}),
    // Timers never fire while prerendering (the page is a snapshot), they only hand back ids.
    setTimeout: () => ++timerId, clearTimeout() {}, setInterval: () => ++timerId, clearInterval() {},
    requestAnimationFrame: () => ++timerId, cancelAnimationFrame() {},
    navigator: { userAgent: 'ruu-prerender', language: 'en', onLine: true },
    performance: { now: () => 0 },
    console, URL, sessionStorage: null,
    document: null,
    addEventListener() {}, scrollTo() {}, innerWidth: 1024, innerHeight: 768,
  };
  doc.win.document = doc;
  // Style and observer queries answer with the element's inline styles / never fire: the page is
  // a snapshot, so a computed style is what the element carries and nothing observes anything yet.
  doc.win.getComputedStyle = (el) => ({ getPropertyValue: (k) => (el && el.styles ? el.styles.get(String(k)) : undefined) ?? '' });
  const NoObserver = class { observe() {} unobserve() {} disconnect() {} };
  doc.win.MutationObserver = NoObserver;
  doc.win.ResizeObserver = NoObserver;
  doc.win.IntersectionObserver = NoObserver;
  // Blob URLs are runtime objects; the prerender hands back a placeholder string.
  let blobId = 0;
  doc.win.URL = class extends URL {};
  doc.win.URL.createObjectURL = () => `blob:prerender/${++blobId}`;
  doc.win.URL.revokeObjectURL = () => {};
  // FontFaceSet: fonts load after the snapshot, so the set starts "loading" and ready never settles.
  doc.fonts = { add() {}, delete() {}, status: 'loading', ready: new Promise(() => {}) };
  return doc;
}

// A DOMParser stand-in for the prerender: the web host's sanitizer parses through DOMParser,
// which node does not have. Only parseFromString(html, 'text/html') is supported, and the
// doctype/html/body wrapper the host adds is folded away, like the browser folds it.
export function makeDOMParser(doc) {
  return class {
    parseFromString(html, mime) {
      if (mime !== 'text/html') throw new Error('fake DOMParser: only text/html is supported');
      const s = String(html)
        .replace(/^\s*<!doctype[^>]*>/i, '')
        .replace(/^\s*<html[^>]*>/i, '')
        .replace(/^\s*<head[^>]*>\s*<\/head>/i, '')
        .replace(/^\s*<body[^>]*>/i, '');
      const body = doc.createElement('body');
      parseInto(body, s, { text: (d) => new TextNode(d), element: (t) => doc.createElement(t) });
      return { body };
    }
  };
}

// ---- canvas prerender stubs ----
// A canvas in a prerendered page is drawn by the boot script at runtime; while prerendering the
// 2d context only needs to exist so the program's setup code runs. Drawing calls do nothing and
// measuring calls return zeros, like a page that has not painted yet.
export class FakeImageData {
  constructor(w, h) {
    this.width = Math.max(0, w | 0); this.height = Math.max(0, h | 0);
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
    this.colorSpace = 'srgb';
  }
}
export class FakeImage {
  constructor() {
    this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; this.width = 0; this.height = 0;
  }
  addEventListener() {}
  removeEventListener() {}
}
export class FakeCanvasGradient { addColorStop() {} }
export class FakePath2D {
  constructor() {}
  arc() {} arcTo() {} bezierCurveTo() {} closePath() {} ellipse() {} lineTo() {} moveTo() {}
  quadraticCurveTo() {} rect() {} roundRect() {}
}
export class FakeDOMMatrix {
  constructor() { this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0; this.is2D = true; }
}
// load() never settles: fonts finish loading after the snapshot, like fetch and timers.
export class FakeFontFace {
  constructor(family, source) { this.family = String(family); this.source = String(source); this.status = 'loading'; }
  load() { return new Promise(() => {}); }
}
const fake2dContext = (canvas) => {
  const noop = () => {};
  return {
    canvas,
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000000', strokeStyle: '#000000',
    lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0,
    shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, shadowColor: 'rgba(0, 0, 0, 0)',
    font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'ltr',
    letterSpacing: '0px', wordSpacing: '0px', fontKerning: 'auto', fontStretch: 'normal',
    fontVariantCaps: 'normal', textRendering: 'auto',
    imageSmoothingEnabled: true, imageSmoothingQuality: 'low', filter: 'none',
    save: noop, restore: noop, reset: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, bezierCurveTo: noop, quadraticCurveTo: noop, arc: noop, arcTo: noop,
    ellipse: noop, rect: noop, roundRect: noop, fill: noop, stroke: noop, clip: noop,
    fillRect: noop, clearRect: noop, strokeRect: noop, fillText: noop, strokeText: noop,
    measureText: () => ({ width: 0, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0, fontBoundingBoxAscent: 0, fontBoundingBoxDescent: 0, emHeightAscent: 0, emHeightDescent: 0, hangingBaseline: 0, alphabeticBaseline: 0, ideographicBaseline: 0 }),
    drawImage: noop,
    getImageData: (x, y, w, h) => new FakeImageData(w, h),
    createImageData: (w, h) => new FakeImageData(w, h),
    putImageData: noop,
    translate: noop, scale: noop, rotate: noop, transform: noop, setTransform: noop, resetTransform: noop,
    getTransform: () => new FakeDOMMatrix(),
    setLineDash: noop, getLineDash: () => [],
    isPointInPath: () => false, isPointInStroke: () => false,
    createLinearGradient: () => new FakeCanvasGradient(),
    createRadialGradient: () => new FakeCanvasGradient(),
    createConicGradient: () => new FakeCanvasGradient(),
    createPattern: () => ({}),
  };
};
// The canvas host's instanceof checks resolve these as globals; the prerender installs them
// around the app import (compiler/site/build.js).
export const CANVAS_GLOBALS = {
  Image: FakeImage, HTMLImageElement: FakeImage, ImageData: FakeImageData,
  CanvasGradient: FakeCanvasGradient, Path2D: FakePath2D, DOMMatrix: FakeDOMMatrix, FontFace: FakeFontFace,
};

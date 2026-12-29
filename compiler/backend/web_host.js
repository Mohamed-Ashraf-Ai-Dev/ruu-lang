// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the `web` library (compiler/stdruu/web.ruu): the functions Ruu reaches
// with `extern "js" fn web_...;`, bound to globalThis.ruuHost.<name>.
//
// installWebHost is one self-contained function so the html build can inline its source into
// program.html with String(installWebHost); it uses nothing from this module's scope.
//
// Contract (what an extern may carry today: bool, string, int32, uint32, float64, unit, and
// callbacks fn() / fn(string)):
//   * DOM nodes, files, sockets, databases, audio are int32 handles. Handle 0 is the page's
//     UI area (#ui), 1 document, 2 window, 3 document.body, 4 document.head. -1 means "none".
//     The same node always gets the same handle. web_release(h) forgets a handle.
//   * An event listener is a callback fn(string) that gets the event type. While it runs the
//     event is "current": web_ev_* read it (properties by name, a fixed whitelist of
//     read-only names), web_ev_prevent / web_ev_stop act on it. The event is only valid
//     during the callback, so a Ruu program copies out what it needs.
//   * An asynchronous operation (fetch, file read, IndexedDB, clipboard) calls fn(string)
//     with a slot id. web_slot_* read the result and web_slot_free releases it.
//   * A failed host call that the program can cause (bad handle, bad selector) reports a
//     message on the page's stderr and then raises, which the runtime turns into a located
//     trap in the Ruu program. Things that can fail in normal use (storage quota, history
//     on file://, clipboard permission) return false / an error slot instead.
export function installWebHost(host, doc, win) {
  const nodes = [doc.getElementById('ui'), doc, win, doc.body, doc.head];
  const ids = new Map(nodes.map((n, i) => [n, i]));
  const fail = (m) => { host.err(`error: web: ${m}\n`); throw new Error(m); };
  const el = (h) => (nodes[h] ?? fail(`no node with handle ${h}`));
  host.$web_el = el; // gl_host.js (gl::start_in) reaches web nodes by handle; ui_host.js keeps its own table in host.$el
  const keep = (n) => {
    if (n === null || n === undefined) return -1;
    let h = ids.get(n);
    if (h === undefined) { h = nodes.length; nodes.push(n); ids.set(n, h); }
    return h;
  };
  // The reverse of $web_el: a host that holds a DOM element (canvas_host holds the canvases it created)
  // asks for that element's web node handle, so a program can reach it with web::Node and canvas::node.
  host.$web_keep = keep;
  const guard = (f) => (...a) => {
    try { return f(...a); } catch (e) { host.err(`error: web handler: ${e && e.message ? e.message : e}\n`); return undefined; }
  };
  const num = (v) => { v = Number(v); return Number.isFinite(v) ? v : 0; };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // ---- slots (results of asynchronous work) ----
  const slots = new Map(); let nextSlot = 1;
  const slot = () => { const id = nextSlot++; const s = { ok: false, text: '', err: '', num: 0, f: {} }; slots.set(id, s); return [id, s]; };
  const settle = (cb, id) => guard(() => cb(String(id)))();
  const sl = (id) => slots.get(id) ?? fail(`no slot ${id}`);

  // ---- properties that may be read or written by name ----
  const PROP_DENY = new Set(['innerHTML', 'outerHTML', 'srcdoc', 'onclick', 'onerror', 'onload']); // set only through web_set_html*
  const EVENT_NUM = new Set(['clientX', 'clientY', 'pageX', 'pageY', 'screenX', 'screenY', 'offsetX', 'offsetY', 'movementX', 'movementY',
    'button', 'buttons', 'detail', 'deltaX', 'deltaY', 'deltaZ', 'deltaMode', 'keyCode', 'which', 'pointerId', 'width', 'height',
    'pressure', 'tiltX', 'tiltY', 'twist', 'timeStamp', 'eventPhase', 'scale', 'rotation', 'propertyName', 'elapsedTime', 'code0']);
  const EVENT_STR = new Set(['type', 'key', 'code', 'data', 'inputType', 'pointerType', 'animationName', 'propertyName', 'oldValue', 'newValue', 'url', 'key']);
  const EVENT_BOOL = new Set(['ctrlKey', 'shiftKey', 'altKey', 'metaKey', 'repeat', 'isComposing', 'isPrimary', 'bubbles', 'cancelable',
    'defaultPrevented', 'isTrusted', 'persisted', 'matches']);
  let cur = null;        // the event being delivered
  let curTarget = null;  // the element a delegated listener matched, else currentTarget
  const listeners = new Map(); let nextL = 1;
  const lbn = new WeakMap(); // node -> ids of its listeners, so clearing a region can drop them (web_release_tree)
  const track = (n, id) => { let a = lbn.get(n); if (!a) lbn.set(n, (a = new Set())); a.add(id); };

  const files = [];      // File handles (int32 index)
  const keepFile = (f) => { files.push(f); return files.length - 1; };
  const file = (h) => files[h] ?? fail(`no file with handle ${h}`);

  // ---- HTML sanitizer: allow-list; scripts, handlers and unsafe URLs never get through ----
  const OK_TAGS = new Set('a abbr b blockquote br button caption code col colgroup dd del details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label legend li main mark nav ol optgroup option p pre q s samp section select small span strong sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr article aside address bdi bdo cite dfn data meter output progress rp rt ruby'.split(' '));
  const DROP_TAGS = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link', 'meta', 'base', 'template', 'noscript', 'svg', 'math', 'title', 'applet', 'audio', 'video', 'source', 'track', 'canvas', 'dialog', 'head']);
  const OK_ATTR = new Set('href src alt title class id width height colspan rowspan type value name placeholder for checked disabled readonly selected multiple min max step rows cols maxlength minlength pattern required target rel lang dir role tabindex open datetime cite start reversed scope headers label action method enctype autocomplete'.split(' '));
  const urlOk = (v, img) => {
    const t = v.replace(/[\u0000-\u0020\u007f-\u009f]/g, '').toLowerCase();
    if (/^(https?:|mailto:|tel:)/.test(t)) return true;
    if (img && /^data:image\/(png|jpeg|gif|webp);/.test(t)) return true;
    return !/^[a-z][a-z0-9+.-]*:/.test(t);   // relative URL, #fragment, ?query
  };
  const sanitizeInto = (target, html, mode) => {
    const parsed = new DOMParser().parseFromString('<!doctype html><body>' + html, 'text/html');
    const out = doc.createDocumentFragment();
    const walk = (src, dst) => {
      for (const c of Array.from(src.childNodes)) {
        if (c.nodeType === 3) { dst.appendChild(doc.createTextNode(c.nodeValue)); continue; }
        if (c.nodeType !== 1) continue;
        const tag = c.localName;
        if (DROP_TAGS.has(tag)) continue;
        if (!OK_TAGS.has(tag)) { walk(c, dst); continue; }
        const n = doc.createElement(tag);
        for (const a of Array.from(c.attributes)) {
          const k = a.name.toLowerCase();
          if (k.startsWith('on')) continue;
          const okName = OK_ATTR.has(k) || k.startsWith('data-') || k.startsWith('aria-');
          if (!okName) continue;
          if ((k === 'href' || k === 'src' || k === 'action') && !urlOk(a.value, tag === 'img' && k === 'src')) continue;
          n.setAttribute(k, a.value);
        }
        if (tag === 'a' && n.getAttribute('target') === '_blank') n.setAttribute('rel', 'noopener noreferrer');
        walk(c, n);
        dst.appendChild(n);
      }
    };
    walk(parsed.body, out);
    if (mode === 'replace') { target.textContent = ''; target.appendChild(out); }
    else target.insertBefore(out, mode === 'prepend' ? target.firstChild : null);
  };

  const parseHeaders = (s) => { const h = {}; for (const line of s.split('\n')) { const i = line.indexOf(':'); if (i > 0) h[line.slice(0, i).trim()] = line.slice(i + 1).trim(); } return h; };
  const parseOpts = (s) => { const o = {}; for (const p of s.split(';')) { const i = p.indexOf('='); if (p.trim()) o[(i < 0 ? p : p.slice(0, i)).trim()] = i < 0 ? '1' : p.slice(i + 1).trim(); } return o; };
  const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

  const st = (kind) => (kind === 1 ? win.sessionStorage : win.localStorage);
  const sockets = []; const dbs = []; const timers = new Map(); let nextT = 1;
  const mqs = []; const observers = [];
  let audioCtx = null;
  // Every AudioContext the page has made, this install's own (web_tone) and any the program builds
  // through webaudio::create(), which reaches the constructor by itself and never passes through
  // this install. A Restart closes all of them: an old run's context outlives the new run and its
  // scheduled tones keep sounding over it.
  const audioCtxs = win.$ruuAudioCtxs || (win.$ruuAudioCtxs = []);
  const trackAudioCtx = (c) => { if (c) audioCtxs.push(c); return c; };
  // webaudio::create() reads AudioContext off js::global(), which in a page is this same window,
  // so wrapping the constructor here is what catches its contexts. Wrapped once per window: a
  // second install finds the marker and reuses the wrapper, and both share one list.
  for (const key of ['AudioContext', 'webkitAudioContext']) {
    const Orig = win[key];
    if (typeof Orig !== 'function' || Orig.$ruuAudioTracked) continue;
    const Tracked = new Proxy(Orig, {
      construct(target, args, newTarget) {
        return trackAudioCtx(Reflect.construct(target, args, newTarget === Tracked ? target : newTarget));
      },
    });
    Object.defineProperty(Tracked, '$ruuAudioTracked', { value: true });
    win[key] = Tracked;
  }

  const evTarget = (ev) => ev.target;
  Object.assign(host, {
    // ---- nodes ----
    web_query: (root, sel) => keep((nodes[root] ?? fail(`no node with handle ${root}`)).querySelector(sel)),
    web_query_all: (root, sel) => Array.from(el(root).querySelectorAll(sel)).map(keep).join(','),
    web_closest: (h, sel) => keep(el(h).closest(sel)),
    web_matches: (h, sel) => el(h).matches(sel),
    web_by_id: (id) => keep(doc.getElementById(id)),
    web_create: (tag) => keep(doc.createElement(tag)),
    web_create_ns: (ns, tag) => keep(doc.createElementNS(ns, tag)),
    web_create_text: (s) => keep(doc.createTextNode(s)),
    web_append: (p, c) => { el(p).appendChild(el(c)); },
    web_prepend: (p, c) => { el(p).prepend(el(c)); },
    web_insert_before: (p, c, ref) => { el(p).insertBefore(el(c), ref < 0 ? null : el(ref)); },
    web_replace: (old, n) => { el(old).replaceWith(el(n)); },
    web_remove: (h) => { el(h).remove(); },
    web_clear: (h) => { el(h).textContent = ''; },
    web_clone: (h, deep) => keep(el(h).cloneNode(deep)),
    web_parent: (h) => keep(el(h).parentNode),
    web_children: (h) => Array.from(el(h).children).map(keep).join(','),
    web_first_child: (h) => keep(el(h).firstElementChild),
    web_next_sibling: (h) => keep(el(h).nextElementSibling),
    web_prev_sibling: (h) => keep(el(h).previousElementSibling),
    web_contains: (a, b) => el(a).contains(el(b)),
    // Forgets the handles and drops the event listeners of every descendant of h (used before
    // rebuilding a region; without this the listener table kept every cleared page alive).
    web_release_tree: (h) => {
      const walk = (x) => { for (const c of Array.from(x.childNodes || [])) { walk(c); const ls = lbn.get(c); if (ls) { for (const id of ls) { const l = listeners.get(id); if (l) { l.n.removeEventListener(l.type, l.fn, l.capture); listeners.delete(id); } } lbn.delete(c); } const i = ids.get(c); if (i !== undefined && i > 4) { ids.delete(c); nodes[i] = null; } } };
      walk(el(h));
    },
    web_release: (h) => { if (h > 4 && nodes[h]) { ids.delete(nodes[h]); nodes[h] = null; } },
    web_tag: (h) => String(el(h).localName ?? el(h).nodeName),
    // text and html
    web_set_text: (h, s) => { el(h).textContent = s; },
    web_get_text: (h) => String(el(h).textContent ?? ''),
    web_set_html: (h, s) => { sanitizeInto(el(h), s, 'replace'); },
    web_append_html: (h, s) => { sanitizeInto(el(h), s, 'append'); },
    web_prepend_html: (h, s) => { sanitizeInto(el(h), s, 'prepend'); },
    web_set_html_raw: (h, s) => { el(h).innerHTML = s; },
    web_get_html: (h) => String(el(h).innerHTML),
    // attributes, classes, styles, properties
    web_set_attr: (h, k, v) => { el(h).setAttribute(k, v); },
    web_get_attr: (h, k) => el(h).getAttribute(k) ?? '',
    web_has_attr: (h, k) => el(h).hasAttribute(k),
    web_remove_attr: (h, k) => { el(h).removeAttribute(k); },
    web_class_add: (h, c) => { el(h).classList.add(c); },
    web_class_remove: (h, c) => { el(h).classList.remove(c); },
    web_class_toggle: (h, c, force) => el(h).classList.toggle(c, force),
    web_class_has: (h, c) => el(h).classList.contains(c),
    web_set_style: (h, k, v) => { el(h).style.setProperty(k, v); },
    web_get_style: (h, k) => String(el(h).style.getPropertyValue(k)),
    web_computed_style: (h, k) => String(win.getComputedStyle(el(h)).getPropertyValue(k)),
    web_remove_style: (h, k) => { el(h).style.removeProperty(k); },
    web_dataset_set: (h, k, v) => { el(h).dataset[k] = v; },
    web_dataset_get: (h, k) => el(h).dataset[k] ?? '',
    web_prop_str: (h, k) => { const v = el(h)[k]; return v === undefined || v === null ? '' : String(v); },
    web_prop_num: (h, k) => num(el(h)[k]),
    web_prop_bool: (h, k) => !!el(h)[k],
    web_set_prop_str: (h, k, v) => { if (PROP_DENY.has(k)) fail(`property ${k} is not settable by name (use set_html)`); el(h)[k] = v; },
    web_set_prop_num: (h, k, v) => { if (PROP_DENY.has(k)) fail(`property ${k} is not settable by name`); el(h)[k] = v; },
    web_set_prop_bool: (h, k, v) => { if (PROP_DENY.has(k)) fail(`property ${k} is not settable by name`); el(h)[k] = v; },
    web_call: (h, name, arg) => {
      const f = el(h)[name];
      if (typeof f !== 'function') fail(`${name} is not a method of this node`);
      const r = arg === '' ? f.call(el(h)) : f.call(el(h), arg);
      if (r && typeof r.catch === 'function') r.catch(() => {});
    },
    web_rect: (h, i) => { const r = el(h).getBoundingClientRect(); return num([r.x, r.y, r.width, r.height, r.right, r.bottom][i]); },
    web_scroll_into_view: (h) => { el(h).scrollIntoView({ block: 'nearest' }); },
    // ---- forms ----
    web_form_pairs: (h) => {
      const f = el(h); const out = [];
      for (const [k, v] of new FormData(f).entries()) out.push([k, typeof v === 'string' ? v : v.name]);
      return JSON.stringify(out);
    },
    web_form_valid: (h) => el(h).checkValidity(),
    web_form_message: (h) => String(el(h).validationMessage ?? ''),
    web_input_files: (h) => { const f = el(h).files; return f ? f.length : 0; },
    web_input_file: (h, i) => { const f = el(h).files; return f && f[i] ? keepFile(f[i]) : -1; },
    web_file_name: (f) => file(f).name,
    web_file_size: (f) => file(f).size,
    web_file_type: (f) => file(f).type,
    web_file_read: (f, mode, cb) => {
      const [id, s] = slot();
      const r = mode === 'base64' ? file(f).arrayBuffer().then(b64) : file(f).text();
      r.then((t) => { s.ok = true; s.text = t; }, (e) => { s.err = String(e && e.message || e); }).then(() => settle(cb, id));
    },
    // ---- events ----
    web_on: (h, type, opts, cb) => {
      const n = el(h); const o = parseOpts(opts); const id = nextL++;
      const fn = guard((ev) => {
        const pc = cur, pt = curTarget; cur = ev; curTarget = ev.currentTarget;
        try { cb(ev.type); } finally { cur = pc; curTarget = pt; }
      });
      n.addEventListener(type, fn, { capture: !!o.capture, once: !!o.once, passive: o.passive === undefined ? undefined : o.passive !== '0' });
      listeners.set(id, { n, type, fn, capture: !!o.capture }); track(n, id);
      return id;
    },
    web_on_delegate: (h, type, sel, opts, cb) => {
      const n = el(h); const o = parseOpts(opts); const id = nextL++;
      const fn = guard((ev) => {
        const t = ev.target && ev.target.closest ? ev.target.closest(sel) : null;
        if (!t || !n.contains(t)) return;
        const pc = cur, pt = curTarget; cur = ev; curTarget = t;
        try { cb(ev.type); } finally { cur = pc; curTarget = pt; }
      });
      n.addEventListener(type, fn, { capture: !!o.capture, passive: o.passive === undefined ? undefined : o.passive !== '0' });
      listeners.set(id, { n, type, fn, capture: !!o.capture }); track(n, id);
      return id;
    },
    web_off: (id) => { const l = listeners.get(id); if (l) { l.n.removeEventListener(l.type, l.fn, l.capture); listeners.delete(id); } },
    web_dispatch: (h, type, bubbles) => { el(h).dispatchEvent(new Event(type, { bubbles, cancelable: true })); },
    web_ev_str: (p) => { if (!cur) fail('no event is being handled'); if (!EVENT_STR.has(p)) fail(`event property ${p} is not a string property`); const v = cur[p]; return v === undefined || v === null ? '' : String(v); },
    web_ev_num: (p) => { if (!cur) fail('no event is being handled'); if (!EVENT_NUM.has(p)) fail(`event property ${p} is not a number property`); return num(cur[p]); },
    web_ev_bool: (p) => { if (!cur) fail('no event is being handled'); if (!EVENT_BOOL.has(p)) fail(`event property ${p} is not a bool property`); return !!cur[p]; },
    web_ev_target: () => (cur ? keep(evTarget(cur)) : fail('no event is being handled')),
    web_ev_current: () => (cur ? keep(curTarget) : fail('no event is being handled')),
    web_ev_prevent: () => { if (cur) cur.preventDefault(); },
    web_ev_stop: () => { if (cur) cur.stopPropagation(); },
    web_ev_stop_now: () => { if (cur) cur.stopImmediatePropagation(); },
    web_ev_touch_count: (kind) => { const t = cur && cur[kind === 1 ? 'changedTouches' : 'touches']; return t ? t.length : 0; },
    web_ev_touch: (kind, i, p) => { const t = cur && cur[kind === 1 ? 'changedTouches' : 'touches']; return t && t[i] ? num(t[i][p]) : 0; },
    web_ev_dt_get: (type) => (cur && cur.dataTransfer ? cur.dataTransfer.getData(type) : ''),
    web_ev_dt_set: (type, v) => { if (cur && cur.dataTransfer) cur.dataTransfer.setData(type, v); },
    web_ev_dt_effect: (eff) => { if (cur && cur.dataTransfer) { cur.dataTransfer.effectAllowed = eff; cur.dataTransfer.dropEffect = eff === 'all' ? 'move' : eff; } },
    web_ev_dt_files: () => (cur && cur.dataTransfer && cur.dataTransfer.files ? cur.dataTransfer.files.length : 0),
    web_ev_dt_file: (i) => (cur && cur.dataTransfer && cur.dataTransfer.files[i] ? keepFile(cur.dataTransfer.files[i]) : -1),
    web_ev_clip_get: (type) => (cur && cur.clipboardData ? cur.clipboardData.getData(type) : ''),
    // ---- timers and frames ----
    web_set_timeout: (ms, cb) => { const id = nextT++; timers.set(id, ['t', win.setTimeout(guard(() => { timers.delete(id); cb(); }), ms)]); return id; },
    web_set_interval: (ms, cb) => { const id = nextT++; timers.set(id, ['i', win.setInterval(guard(() => cb()), ms)]); return id; },
    web_raf: (cb) => { const id = nextT++; timers.set(id, ['r', win.requestAnimationFrame(guard((t) => { timers.delete(id); cb(String(t)); }))]); return id; },
    web_clear_timer: (id) => {
      const t = timers.get(id); if (!t) return;
      if (t[0] === 't') win.clearTimeout(t[1]); else if (t[0] === 'i') win.clearInterval(t[1]); else win.cancelAnimationFrame(t[1]);
      timers.delete(id);
    },
    web_now: () => win.performance.now(),
    web_epoch_ms: () => Date.now(),
    // ---- fetch ----
    web_fetch: (method, url, headers, body, opts, cb) => {
      const [id, s] = slot(); const o = parseOpts(opts);
      const init = { method, headers: parseHeaders(headers) };
      if (o.body_b64 === '1') { const bin = atob(body); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); init.body = u; }
      else if (body !== '' || o.has_body === '1') init.body = body;
      if (o.credentials) init.credentials = o.credentials;
      if (o.mode) init.mode = o.mode;
      if (o.cache) init.cache = o.cache;
      if (o.redirect) init.redirect = o.redirect;
      let timer = 0, timedOut = false;
      if (o.timeout) { const ac = new AbortController(); init.signal = ac.signal; timer = win.setTimeout(() => { timedOut = true; ac.abort(); }, Number(o.timeout)); }
      win.fetch(url, init).then(async (r) => {
        const text = o.binary === '1' ? b64(await r.arrayBuffer()) : await r.text();
        const hs = {}; r.headers.forEach((v, k) => { hs[k] = v; });
        s.ok = true; s.num = r.status; s.text = text;
        s.f = { statusText: r.statusText, url: r.url, redirected: String(r.redirected), type: r.type, headers: JSON.stringify(hs) };
      }).catch((e) => { s.err = timedOut ? 'timeout' : String(e && e.message || e); })
        .then(() => { if (timer) win.clearTimeout(timer); settle(cb, id); });
    },
    web_slot_ok: (id) => sl(id).ok,
    web_slot_text: (id) => sl(id).text,
    web_slot_err: (id) => sl(id).err,
    web_slot_num: (id) => sl(id).num,
    web_slot_field: (id, k) => sl(id).f[k] ?? '',
    web_slot_free: (id) => { slots.delete(id); },
    // ---- websocket ----
    web_ws_open: (url, protocols) => {
      const w = protocols ? new win.WebSocket(url, protocols.split(',')) : new win.WebSocket(url);
      sockets.push(w); return sockets.length - 1;
    },
    web_ws_on: (h, what, cb) => {
      const w = sockets[h] ?? fail(`no socket ${h}`);
      if (what === 'message') w.addEventListener('message', guard((e) => cb(typeof e.data === 'string' ? e.data : '[binary]')));
      else if (what === 'close') w.addEventListener('close', guard((e) => cb(`${e.code} ${e.reason}`)));
      else w.addEventListener(what, guard(() => cb()));
    },
    web_ws_on0: (h, what, cb) => { (sockets[h] ?? fail(`no socket ${h}`)).addEventListener(what, guard(() => cb())); },
    web_ws_send: (h, s) => { const w = sockets[h] ?? fail(`no socket ${h}`); if (w.readyState !== 1) return false; w.send(s); return true; },
    web_ws_close: (h, code, reason) => { (sockets[h] ?? fail(`no socket ${h}`)).close(code || 1000, reason); },
    web_ws_state: (h) => (sockets[h] ?? fail(`no socket ${h}`)).readyState,
    // ---- storage ----
    web_storage_get: (k, key) => { try { return st(k).getItem(key) ?? ''; } catch { return ''; } },
    web_storage_has: (k, key) => { try { return st(k).getItem(key) !== null; } catch { return false; } },
    web_storage_set: (k, key, v) => { try { st(k).setItem(key, v); return true; } catch { return false; } },
    web_storage_remove: (k, key) => { try { st(k).removeItem(key); } catch { /* unavailable */ } },
    web_storage_clear: (k) => { try { st(k).clear(); } catch { /* unavailable */ } },
    web_storage_len: (k) => { try { return st(k).length; } catch { return 0; } },
    web_storage_key: (k, i) => { try { return st(k).key(i) ?? ''; } catch { return ''; } },
    web_cookie_get: () => doc.cookie,
    web_cookie_set: (s) => { doc.cookie = s; },
    // IndexedDB: string keys, string values (store JSON if you need structure).
    web_idb_open: (name, store, cb) => {
      const [id, s] = slot();
      let req;
      try { req = win.indexedDB.open(name, 1); } catch (e) { s.err = String(e && e.message || e); win.setTimeout(() => settle(cb, id), 0); return; }
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store); };
      req.onsuccess = () => { dbs.push({ db: req.result, store }); s.ok = true; s.num = dbs.length - 1; settle(cb, id); };
      req.onerror = () => { s.err = String(req.error && req.error.message || 'indexeddb error'); settle(cb, id); };
    },
    web_idb_op: (h, op, key, value, cb) => {
      const [id, s] = slot(); const d = dbs[h] ?? fail(`no database ${h}`);
      try {
        const tx = d.db.transaction(d.store, op === 'get' || op === 'keys' || op === 'count' || op === 'all' ? 'readonly' : 'readwrite');
        const os = tx.objectStore(d.store); let r;
        if (op === 'put') r = os.put(value, key);
        else if (op === 'get') r = os.get(key);
        else if (op === 'delete') r = os.delete(key);
        else if (op === 'clear') r = os.clear();
        else if (op === 'count') r = os.count();
        else if (op === 'keys') r = os.getAllKeys();
        else if (op === 'all') { r = os.getAllKeys(); }
        else fail(`unknown idb op ${op}`);
        r.onsuccess = () => {
          s.ok = true;
          if (op === 'get') { s.f.found = r.result === undefined ? '0' : '1'; s.text = r.result === undefined ? '' : String(r.result); }
          else if (op === 'count') s.num = r.result;
          else if (op === 'keys') s.text = JSON.stringify(r.result.map(String));
          else if (op === 'all') {
            const keys = r.result; const vr = os.getAll();
            vr.onsuccess = () => { s.text = JSON.stringify(keys.map((k, i) => [String(k), String(vr.result[i])])); settle(cb, id); };
            return;
          }
          settle(cb, id);
        };
        r.onerror = () => { s.err = String(r.error && r.error.message || 'indexeddb error'); settle(cb, id); };
      } catch (e) { s.err = String(e && e.message || e); win.setTimeout(() => settle(cb, id), 0); }
    },
    // ---- location, history ----
    web_loc: (part) => String(win.location[part] ?? ''),
    web_history_push: (url) => { try { win.history.pushState(null, '', url); return true; } catch { return false; } },
    web_history_replace: (url) => { try { win.history.replaceState(null, '', url); return true; } catch { return false; } },
    web_history_go: (n) => { win.history.go(n); },
    web_history_len: () => win.history.length,
    web_navigate: (url) => { win.location.assign(url); },
    web_reload: () => { win.location.reload(); },
    web_url_encode: (s) => encodeURIComponent(s),
    web_url_decode: (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } },
    // ---- window, document, navigator ----
    web_win_num: (p) => num(win[p]),
    web_scroll_to: (x, y, smooth) => { win.scrollTo({ left: x, top: y, behavior: smooth ? 'smooth' : 'auto' }); },
    web_doc_str: (p) => String(doc[p] ?? ''),
    web_set_doc_str: (p, v) => { if (p !== 'title') fail(`document property ${p} is not settable`); doc.title = v; },
    web_nav_str: (p) => String(win.navigator[p] ?? ''),
    web_nav_bool: (p) => !!win.navigator[p],
    web_alert: (s) => { win.alert(s); },
    web_confirm: (s) => win.confirm(s),
    web_prompt: (s, d) => win.prompt(s, d) ?? '',
    web_console: (level, s) => { (win.console[level] || win.console.log).call(win.console, s); },
    web_mq_matches: (q) => win.matchMedia(q).matches,
    web_mq_on: (q, cb) => { const m = win.matchMedia(q); const fn = guard((e) => cb(e.matches ? 'true' : 'false')); m.addEventListener('change', fn); mqs.push({ m, fn }); return mqs.length - 1; },
    // ---- clipboard, download ----
    web_clip_write: (text, cb) => {
      const [id, s] = slot();
      const legacy = () => {
        const t = doc.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
        doc.body.appendChild(t); t.select(); let ok = false;
        try { ok = doc.execCommand('copy'); } catch { ok = false; }
        t.remove(); return ok;
      };
      const done = () => { s.ok = true; settle(cb, id); };
      const bad = (e) => { if (legacy()) { s.ok = true; } else { s.err = String(e && e.message || e); } settle(cb, id); };
      if (win.navigator.clipboard && win.navigator.clipboard.writeText) win.navigator.clipboard.writeText(text).then(done, bad);
      else win.setTimeout(() => bad(new Error('clipboard unavailable')), 0);
    },
    web_clip_read: (cb) => {
      const [id, s] = slot();
      const bad = (e) => { s.err = String(e && e.message || e); settle(cb, id); };
      if (win.navigator.clipboard && win.navigator.clipboard.readText) win.navigator.clipboard.readText().then((t) => { s.ok = true; s.text = t; settle(cb, id); }, bad);
      else win.setTimeout(() => bad(new Error('clipboard unavailable')), 0);
    },
    web_download: (name, mime, data, isBase64) => {
      let blob;
      if (isBase64) { const bin = atob(data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); blob = new Blob([u], { type: mime }); }
      else blob = new Blob([data], { type: mime });
      const u = win.URL.createObjectURL(blob); const a = doc.createElement('a');
      a.href = u; a.download = name; a.style.display = 'none'; doc.body.appendChild(a); a.click(); a.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(u), 10000);
    },
    // ---- observers: intersection ("1|ratio" per entry), resize ("w|h"), mutation ("type|name|added|removed") ----
    web_observe: (kind, h, opts, cb) => {
      const n = el(h); const o = parseOpts(opts); let ob;
      if (kind === 'intersection') {
        ob = new win.IntersectionObserver(guard((es) => { for (const e of es) cb(`${e.isIntersecting ? 1 : 0}|${e.intersectionRatio}`); }), { threshold: o.threshold ? o.threshold.split(',').map(Number) : 0 });
      } else if (kind === 'resize') {
        ob = new win.ResizeObserver(guard((es) => { for (const e of es) cb(`${e.contentRect.width}|${e.contentRect.height}`); }));
      } else if (kind === 'mutation') {
        ob = new win.MutationObserver(guard((rs) => { for (const r of rs) cb(`${r.type}|${r.attributeName ?? ''}|${r.addedNodes.length}|${r.removedNodes.length}`); }));
      } else fail(`unknown observer kind ${kind}`);
      if (kind === 'mutation') ob.observe(n, { childList: true, attributes: true, characterData: true, subtree: o.subtree === '1' });
      else ob.observe(n);
      observers.push(ob); return observers.length - 1;
    },
    web_observer_stop: (id) => { const ob = observers[id]; if (ob) { ob.disconnect(); observers[id] = null; } },
    web_dispose: () => {
      // Page Restart: everything this install set in motion dies here, or the old run's timers,
      // sockets, listeners and observers keep firing next to the new one. html.js and
      // wasm_html.js call this on the old host before a fresh installWebHost.
      for (const [, t] of timers) { if (t[0] === 't') win.clearTimeout(t[1]); else if (t[0] === 'i') win.clearInterval(t[1]); else win.cancelAnimationFrame(t[1]); }
      timers.clear();
      for (const [, l] of listeners) { try { l.n.removeEventListener(l.type, l.fn, l.capture); } catch { /* node already gone */ } }
      listeners.clear();
      for (const w of sockets) { try { w && w.close(); } catch { /* already closed */ } }
      sockets.length = 0;
      for (const d of dbs) { try { d && d.db && d.db.close(); } catch { /* already closed */ } }
      dbs.length = 0;
      for (const q of mqs) { try { q && q.m.removeEventListener('change', q.fn); } catch { /* gone */ } }
      mqs.length = 0;
      for (const ob of observers) { try { ob && ob.disconnect(); } catch { /* gone */ } }
      observers.length = 0;
      // Each context exactly once: one the program already closed (webaudio::close) says so in
      // state, and the list is emptied here, so a second dispose closes nothing and cannot throw.
      for (const c of audioCtxs) { try { if (c && c.state !== 'closed') c.close(); } catch { /* gone */ } }
      audioCtxs.length = 0;
      audioCtx = null;
    },
    web_blob_url: (mime, data) => { const bin = atob(data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return win.URL.createObjectURL(new Blob([u], { type: mime })); },
    web_blob_revoke: (url) => { win.URL.revokeObjectURL(url); },
    // ---- audio ----
    web_audio_new: (url) => { const a = new win.Audio(); a.src = url; a.preload = 'auto'; return keep(a); },
    web_audio_play: (h, cb) => {
      const [id, s] = slot(); const a = el(h);
      let p; try { p = a.play(); } catch (e) { s.err = String(e && e.message || e); win.setTimeout(() => settle(cb, id), 0); return; }
      Promise.resolve(p).then(() => { s.ok = true; }, (e) => { s.err = String(e && e.message || e); }).then(() => settle(cb, id));
    },
    web_tone: (freq, ms, vol) => {
      try {
        const AC = win.AudioContext || win.webkitAudioContext; if (!AC) return false;
        audioCtx = audioCtx || new AC();
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.frequency.value = freq; g.gain.value = vol; o.connect(g); g.connect(audioCtx.destination);
        o.start(); o.stop(audioCtx.currentTime + ms / 1000);
        return true;
      } catch { return false; }
    },
  });
}

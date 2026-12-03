// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the web UI layer: the functions a Ruu program reaches with
// `extern "js" fn ui_...;` (they bind to globalThis.ruuHost.<name>).
//
// installUiHost is written as one self-contained function so the html build can inline its
// source into program.html with String(installUiHost); it must not use anything from this
// module's scope. Types are the ones extern allows: bool, string, int32, uint32, float64 and
// unit. Elements and canvases are int32 handles; handle 0 is the page's UI area.
//
//   DOM     ui_create(tag) -> h        ui_append(parent, child)     ui_remove(h)   ui_clear(h)
//           ui_set_text(h, s)          ui_set_attr(h, name, value)  ui_set_style(h, name, value)
//           ui_set_value(h, s)         ui_get_value(h) -> string    ui_set_checked(h, b)
//           ui_get_checked(h) -> bool  ui_focus(h)
//           ui_on_click(h, f)          ui_on_input(h, f)   (f is a Ruu function value: fn() / fn(string))
//   canvas  cv_create(w, h) -> h       cv_clear(c)                  cv_fill_style(c, css)
//           cv_fill_rect(c, x, y, w, h)   cv_stroke_rect(c, x, y, w, h)   cv_line(c, x1, y1, x2, y2)
//           cv_fill_text(c, s, x, y, px)  cv_text_width(c, s, px) -> float64
//           cv_draw_image(c, url, x, y, w, h)   draws in call order: later draws on that canvas wait
//                              for the image, a cached image draws at once
//           cv_draw_image_then(c, url, x, y, w, h, f)   same, and runs f() once it is on the canvas
//           cv_on_click(c, f)  f: fn(), then cv_click_x(c) / cv_click_y(c) -> float64 give the tap
//                              in canvas coordinates
//   page    ui_width() -> float64      ui_log(s)
//
// A bad handle, a missing element or a throwing handler is reported on the page's output
// (stderr), not swallowed, and the Ruu program keeps running.
export function installUiHost(host, doc) {
  const nodes = [doc.getElementById('ui')];
  const bad = (what, h) => { throw new Error(`ui: ${what}: no element with handle ${h}`); };
  // A handle whose element was removed (ui_remove, ui_clear of an ancestor) is a tombstone, not a
  // hole: using it reports `no element ... removed` on the page's stderr and does nothing, so a
  // write to a stale handle is seen and the program keeps running. A handle that never existed
  // still stops the program.
  const GONE = Symbol('removed');
  const ghost = doc.createElement('canvas');
  const el = (h) => {
    const n = nodes[h];
    if (n === GONE) {
      host.err(`error: ui: no element with handle ${h}: it was removed (ui_remove or ui_clear), so the call changed nothing\n`);
      return ghost;
    }
    return n ?? bad('bad handle', h);
  };
  const forget = (root, includeRoot) => {
    const all = includeRoot ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
    for (const n of all) if (n.$h > 0 && nodes[n.$h] === n) nodes[n.$h] = GONE;
  };
  const keep = (n) => { nodes.push(n); n.$h = nodes.length - 1; return nodes.length - 1; };
  const guard = (f) => (...a) => {
    try { return f(...a); } catch (e) { host.err(`error: ui handler: ${e && e.message ? e.message : e}\n`); return undefined; }
  };
  const ctxOf = (h) => {
    const c = el(h);
    if (!c.getContext) bad('not a canvas', h);
    return c.getContext('2d');
  };
  // Used by compiler/backend/site_host.js, which shares this handle table.
  host.ui_keep = keep;
  host.ui_node = el;
  host.ui_free = (h) => { if (h > 0) nodes[h] = undefined; };
  const queues = new Map();   // canvas handle -> draws waiting for an image: [{ ready, run }]
  const images = new Map();   // url -> Image
  const drain = async (c, q) => {
    for (let i = 0; i < q.length; i++) { await q[i].ready; q[i].run(); }
    queues.delete(c);          // no await between the last check and this, so nothing slips past
  };
  const enqueue = (c, item) => {
    const q = queues.get(c);
    if (q) { q.push(item); return; }
    const nq = [item];
    queues.set(c, nq);
    drain(c, nq);
  };
  const op = (c, f) => {
    const x = ctxOf(c);
    if (queues.has(c)) enqueue(c, { ready: undefined, run: () => f(x) }); else f(x);
  };
  const drawImage = (c, url, a, b, w, h, done) => {
    const x = ctxOf(c);
    let img = images.get(url);
    if (!img) { img = new Image(); img.src = url; images.set(url, img); }
    const run = () => {
      if (img.naturalWidth > 0) x.drawImage(img, a, b, w, h);
      else { host.err(`error: ui: image did not load: ${url}\n`); images.delete(url); }
      if (done) done();
    };
    if (!queues.has(c) && img.complete) { run(); return; }
    const ready = img.complete ? undefined : new Promise((r) => {
      img.addEventListener('load', r, { once: true });
      img.addEventListener('error', r, { once: true });
    });
    enqueue(c, { ready, run });
  };
  const font = (px) => `${px}px system-ui, sans-serif`;
  host.$el = el; host.$keep = keep; host.$nodes = nodes; // shared handle table: canvas_host.js stores its objects in it too
  Object.assign(host, {
    $el: el, // lets the other browser-host files (gl_host.js) reach elements by handle
    ui_create: (tag) => keep(doc.createElement(tag)),
    ui_append: (p, c) => { el(p).appendChild(el(c)); },
    ui_remove: (h) => { const n = el(h); if (n !== ghost) { forget(n, true); n.remove(); } },
    ui_clear: (h) => { const n = el(h); if (n !== ghost) { forget(n, false); n.textContent = ''; } },
    ui_set_text: (h, s) => { el(h).textContent = s; },
    ui_set_attr: (h, k, v) => { el(h).setAttribute(k, v); },
    ui_set_style: (h, k, v) => { el(h).style.setProperty(k, v); },
    ui_set_value: (h, s) => { el(h).value = s; },
    ui_get_value: (h) => String(el(h).value ?? ''),
    ui_set_checked: (h, b) => { el(h).checked = !!b; },
    ui_get_checked: (h) => !!el(h).checked,
    ui_focus: (h) => { el(h).focus(); },
    ui_on_click: (h, f) => { el(h).addEventListener('click', guard(() => f())); },
    ui_on_input: (h, f) => { const n = el(h); n.addEventListener('input', guard(() => f(String(n.value)))); },
    // The width an element appended now would get. #ui is display:none while empty, so measure
    // it shown (an inline display overrides the stylesheet rule), then put it back.
    ui_width: () => {
      const u = doc.getElementById('ui');
      if (u.clientWidth > 0) return u.clientWidth;
      const was = u.style.display;
      u.style.display = 'block';
      const w = u.clientWidth;
      u.style.display = was;
      return w;
    },
    ui_log: (s) => { host.out(s + '\n'); },
    cv_create: (w, h) => {
      const c = doc.createElement('canvas');
      c.width = w; c.height = h;
      c.style.maxWidth = '100%';
      c.style.touchAction = 'manipulation';
      return keep(c);
    },
    // Drawing is ordered per canvas. An image that is not loaded yet holds a queue on its canvas;
    // every later draw call, cv_clear included, waits in that queue and runs after the image
    // lands, so the picture always shows what the calls said, in the order they were made.
    // Images are cached by url (one Image per url, not one per call); a cached image draws at
    // once. cv_draw_image_then runs its callback after the image is on the canvas.
    cv_clear: (c) => { op(c, (x) => x.clearRect(0, 0, x.canvas.width, x.canvas.height)); },
    cv_fill_style: (c, css) => { op(c, (x) => { x.fillStyle = css; x.strokeStyle = css; }); },
    cv_fill_rect: (c, a, b, w, h) => { op(c, (x) => x.fillRect(a, b, w, h)); },
    cv_stroke_rect: (c, a, b, w, h) => { op(c, (x) => x.strokeRect(a, b, w, h)); },
    cv_line: (c, x1, y1, x2, y2) => { op(c, (x) => { x.beginPath(); x.moveTo(x1, y1); x.lineTo(x2, y2); x.stroke(); }); },
    cv_fill_text: (c, s, a, b, px) => { op(c, (x) => { x.font = font(px); x.textBaseline = 'top'; x.fillText(s, a, b); }); },
    cv_text_width: (c, s, px) => { const x = ctxOf(c); x.font = font(px); return x.measureText(s).width; },
    cv_draw_image: (c, url, a, b, w, h) => { drawImage(c, url, a, b, w, h, null); },
    cv_draw_image_then: (c, url, a, b, w, h, f) => { drawImage(c, url, a, b, w, h, f); },
    cv_on_click: (c, f) => {
      const n = el(c);
      n.addEventListener('click', guard((ev) => {
        const r = n.getBoundingClientRect();
        n.$x = (ev.clientX - r.left) * (n.width / r.width);
        n.$y = (ev.clientY - r.top) * (n.height / r.height);
        f();
      }));
    },
    cv_click_x: (c) => el(c).$x ?? 0,
    cv_click_y: (c) => el(c).$y ?? 0,
  });
}

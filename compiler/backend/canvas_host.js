// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the `canvas` library (compiler/stdruu/canvas.ruu): the c2d_* functions a
// Ruu program reaches with `extern "js" fn c2d_...;`. They bind to globalThis.ruuHost on the js
// backend and become wasm imports on the wasm backend (compiler/backend/wasm_host.js), so one
// canvas.ruu serves both.
//
// Everything is an int32 handle in the same table the ui_ functions use (installUiHost must run
// first): canvases and images are DOM nodes, so ui_append puts a canvas on the page; gradients,
// patterns, image data, Path2D objects and font faces are plain objects in the same table.
// c2d_release(h) drops one. Properties go through whitelisted c2d_set_num/str/bool and
// c2d_get_num/str/bool, so the host stays small and the Canvas 2D property set is complete.
//
// installCanvasHost is one self-contained function (the html builds inline String(fn)).
export function installCanvasHost(host, doc) {
  const el = host.$el, keep = host.$keep;
  const bad = (m) => { throw new Error('canvas: ' + m); };
  const guard = (f) => (...a) => {
    try { return f(...a); } catch (e) { host.err(`error: canvas handler: ${e && e.message ? e.message : e}\n`); return undefined; }
  };
  const cv = (h) => { const c = el(h); if (!(c && c.getContext)) bad(`handle ${h} is not a canvas`); return c; };
  const ctxOf = (c) => c.$ctx ?? (c.$ctx = c.getContext('2d'));
  const ctx = (h) => ctxOf(cv(h));
  // THE DEVICE PIXEL RATIO, APPLIED BY THE HOST SO NO PROGRAM HAS TO KNOW IT. A canvas has two
  // sizes: its backing store (width/height - the pixels the browser rasterizes into) and its CSS box
  // (style.width/height - the space it occupies on the page). Setting only the backing store is what
  // this host used to do, so a 360-pixel canvas on a 3x phone was stretched to 1080 and every stroke
  // came out soft; making each app carry the ratio itself is a rule every future app forgets. Here
  // both are set, and the context is composed with the same ratio, so a program that draws at 360
  // logical pixels lands on 1080 device pixels with its coordinates unchanged.
  // 1 here is not a default that hides a ratio: it is what a host with no screen reports (node, a
  // worker). A browser always has one, every rendering test either forces one or asserts the ratio
  // the page itself reports, and no conversion below falls back to 1 - each one reads the ratio of
  // the canvas it converts for.
  const ratio = () => { const d = globalThis.devicePixelRatio; return Number.isFinite(d) && d > 0 ? d : 1; };
  const deviceTransform = (k, r) => k.setTransform(r, 0, 0, r, 0, 0);
  const dprOf = (c) => c.$c2dpr ?? ratio();
  // WHERE THE TWO UNITS MEET, AND NOWHERE ELSE. A program's numbers are LOGICAL - it draws at
  // logical pixels, it reads a pointer at logical pixels, it asks an image for its logical size -
  // and the host owns the ratio. Exactly four places cross the boundary, all of them in this file:
  //
  //   the backing store and the transform   logical -> device, at sizing, reset and set_transform
  //     (already composed: setTransform(r,0,0,r,0,0), and get_transform divides back out).
  //   the pointer in c2d_on                 CSS pixels -> logical. A canvas's CSS box is laid out in
  //     CSS pixels, which ARE the program's unit because style.width is set to the logical width,
  //     so the only conversion is the box's own scale (maxWidth:100% can shrink it). The backing
  //     store is not in this path at all; dividing by it is what multiplied the ratio into every
  //     hit test, and a tap at logical 100 arrived as 200 at ratio 2.
  //   a bitmap's pixel size -> logical      image_width/height, draw_image's implicit size and
  //     draw_image_sub's source rectangle. A bitmap's pixels are DEVICE pixels - a canvas's backing
  //     store, the PNG a canvas encodes, the PNG a decoder returns - so its logical size is its
  //     pixel size over the ratio. intrinsicOf/toLogical below are that conversion, once.
  //   shadowOffsetX/Y and shadowBlur        logical -> device. Both are applied in the output
  //     bitmap's space and NOT through the transform, so both have to be scaled by hand; an unscaled
  //     logical offset landed at 1/ratio of where it was asked, and an unscaled blur is a penumbra
  //     at 1/ratio of its width - measured at ratio 2 with blur 10, alpha 37/1/0 at logical
  //     152/156/160 past the edge where ratio 1 gives 82/27/4. One rule, one place, both properties.
  //   a pattern's tile                      device -> logical. A pattern is created from a canvas,
  //     whose bitmap is ratio times its logical size, and it paints one bitmap pixel per user unit -
  //     so a tile meant to be ten logical pixels wide is ten times the ratio. The pattern's own
  //     transform carries 1/ratio, and a program's pattern_transform composes with it rather than
  //     replacing it, so a program asking for a 2x tile still gets a 2x LOGICAL tile.
  //
  // canvas.ruu converts nothing. A wrapper there doing arithmetic on a coordinate would be a second
  // rule meeting this one in the middle, which is the thing this file exists to prevent.
  const intrinsicOf = (o) => [o.naturalWidth ?? o.width ?? 0, o.naturalHeight ?? o.height ?? 0];
  const toLogical = (c, n) => n / dprOf(cv(c));
  // Properties the browser applies in device space, so a program's logical value has to be scaled.
  const DEVICE_PROPS = new Set(['shadowOffsetX', 'shadowOffsetY', 'shadowBlur']);
  const sizeCanvas = (c, w, h) => {
    const r = ratio();
    // $c2w/$c2h, NOT $w/$h: the ui host keeps a node's handle index in `$h` (ui_host.js:48), so a
    // canvas that stored its logical height there would report the handle number instead - which is
    // exactly what a first cut of this did, and it read as `height=1` on the fixture.
    c.$c2w = w; c.$c2h = h; c.$c2dpr = r;
    c.width = Math.max(1, Math.round(w * r));
    c.height = Math.max(1, Math.round(h * r));
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    c.style.maxWidth = '100%';
    // Assigning width or height resets the context to the identity matrix, so the device scale is
    // composed AFTER the assignment; doing it before would be erased by the resize itself.
    deviceTransform(ctxOf(c), r);
    return c;
  };
  const of = (h, K, what) => { const o = el(h); if (!(o instanceof K)) bad(`handle ${h} is not ${what}`); return o; };
  const pathOf = (h) => { const o = el(h); return typeof Path2D !== 'undefined' && o instanceof Path2D ? o : ctx(h); };
  const grad = (h) => of(h, CanvasGradient, 'a gradient');
  const idata = (h) => of(h, ImageData, 'image data');
  // Every ImageData this host makes, counted. A UI frame that creates one per frame is the
  // allocation that matters here and no Ruu-side instrument can see it, so the count is the
  // measurement: a program asks for it and prints it.
  let idataAllocs = 0;
  const NUM = new Set(['globalAlpha', 'lineWidth', 'miterLimit', 'lineDashOffset', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY']);
  const STR = new Set(['globalCompositeOperation', 'lineCap', 'lineJoin', 'font', 'textAlign', 'textBaseline', 'direction', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering', 'imageSmoothingQuality', 'filter', 'shadowColor', 'fillStyle', 'strokeStyle']);
  const BOOL = new Set(['imageSmoothingEnabled']);
  const okp = (set, p) => { if (!set.has(p)) bad(`unknown property '${p}'`); return p; };
  const rule = (r) => (r === 'evenodd' ? 'evenodd' : 'nonzero');
  const METRICS = ['width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'actualBoundingBoxAscent', 'actualBoundingBoxDescent', 'fontBoundingBoxAscent', 'fontBoundingBoxDescent', 'emHeightAscent', 'emHeightDescent', 'hangingBaseline', 'alphabeticBaseline', 'ideographicBaseline'];
  const evs = new Map();
  // Listeners registered by c2d_on, per handle, so c2d_release can take them off again: a key
  // listener lives on the document, not the element, and would otherwise keep calling a handler
  // for a released canvas forever.
  const listeners = new Map();
  // Set by c2d_stop: the page is restarting, so this install must go quiet. A stopped install
  // drops animation frames (the program re-registers its loop inside the frame callback, so the
  // loop dies with the install) and its c2d_on listeners are removed, including the ones on the
  // document. Without this a restarted page keeps the old program's loop and key handlers alive
  // next to the new run.
  let stopped = false;
  Object.assign(host, {
    c2d_stop: () => {
      stopped = true;
      for (const ls of listeners.values()) for (const [tgt, name, fn] of ls) tgt.removeEventListener(name, fn);
      listeners.clear();
      evs.clear();
      // The old program will never run again, so nothing else can release what its handles hold:
      // a blob URL from c2d_image_from_bytes pins its Blob for the page's life, and a font face
      // stays in document.fonts. c2d_release does this for a handle the program drops; this does
      // it for every handle the install kept.
      for (const o of host.$nodes) {
        if (!o) continue;
        if (o.$objUrl) { try { URL.revokeObjectURL(o.$objUrl); } catch { /* already revoked */ } o.$objUrl = null; }
        if (typeof FontFace !== 'undefined' && o instanceof FontFace && doc.fonts && doc.fonts.delete) { try { doc.fonts.delete(o); } catch { /* not in the set */ } }
      }
    },
    c2d_create: (w, h) => keep(sizeCanvas(doc.createElement('canvas'), w, h)),
    c2d_create_ex: (w, h, alpha, willRead) => {
      const c = doc.createElement('canvas');
      c.$ctx = c.getContext('2d', { alpha: !!alpha, willReadFrequently: !!willRead });
      return keep(sizeCanvas(c, w, h));
    },
    // Drops a handle. Also returns what the handle held: a blob URL made by
    // c2d_image_from_bytes is revoked (each one pins its Blob in memory until then), a font face
    // is taken out of the document's set, and listeners registered with c2d_on are removed.
    c2d_release: (h) => {
      const o = el(h);
      if (o && o.$objUrl) { try { URL.revokeObjectURL(o.$objUrl); } catch { /* already revoked */ } o.$objUrl = null; }
      if (typeof FontFace !== 'undefined' && o instanceof FontFace && doc.fonts && doc.fonts.delete) { try { doc.fonts.delete(o); } catch { /* not in the set */ } }
      const ls = listeners.get(h);
      if (ls) { for (const [tgt, name, fn] of ls) tgt.removeEventListener(name, fn); listeners.delete(h); }
      evs.delete(h);
      host.$nodes[h] = null;
    },
    // The LOGICAL size, which is what a program means when it lays something out. The backing store
    // is that number times the ratio, and a program that asked for 360 must get 360 back.
    c2d_width: (c) => { const n = cv(c); return n.$c2w ?? n.width; },
    c2d_height: (c) => { const n = cv(c); return n.$c2h ?? n.height; },
    // THE CANVAS AS A WEB NODE. A canvas handle belongs to the ui table and a web handle to the web
    // table, so a program that holds a canvas cannot reach the element with web:: until this returns the
    // web handle for it (canvas::node). Named refusal, not a silent -1: a page with a canvas and no web
    // host has no node to give, and the message says which call needs what.
    c2d_web_node: (c) => {
      if (!host.$web_keep) bad('canvas::node needs the web host: this page has a canvas but no web module installed');
      return host.$web_keep(cv(c));
    },
    c2d_resize: (c, w, h) => { sizeCanvas(cv(c), w, h); },
    c2d_dpr: () => ratio(),
    // state and transforms
    c2d_save: (c) => { ctx(c).save(); },
    c2d_restore: (c) => { ctx(c).restore(); },
    // reset() clears the canvas AND returns the context to its initial state, transform included -
    // so the device scale has to be composed again or the first reset in any app unsharpens it.
    c2d_reset: (c) => { const k = ctx(c); k.reset(); deviceTransform(k, dprOf(cv(c))); },
    c2d_scale: (c, x, y) => { ctx(c).scale(x, y); },
    c2d_rotate: (c, a) => { ctx(c).rotate(a); },
    c2d_translate: (c, x, y) => { ctx(c).translate(x, y); },
    c2d_transform: (c, a, b, cc, d, e, f) => { ctx(c).transform(a, b, cc, d, e, f); },
    // The three absolute transform setters take LOGICAL coordinates and compose the device scale, so
    // set_transform(get_transform()) is an identity round trip rather than a square of the ratio.
    c2d_set_transform: (c, a, b, cc, d, e, f) => { const r = dprOf(cv(c)); ctx(c).setTransform(a * r, b * r, cc * r, d * r, e * r, f * r); },
    c2d_reset_transform: (c) => { deviceTransform(ctx(c), dprOf(cv(c))); },
    c2d_get_transform: (c, i) => { const m = ctx(c).getTransform(); const r = dprOf(cv(c)); return [m.a / r, m.b / r, m.c / r, m.d / r, m.e / r, m.f / r][i] ?? bad('transform index 0..5'); },
    // properties
    // shadowOffsetX/Y are device-space properties: the program's value is logical, so it goes out
    // multiplied by the ratio and comes back divided by it. The getter round-trips what was set.
    c2d_set_num: (c, p, v) => { ctx(c)[okp(NUM, p)] = DEVICE_PROPS.has(p) ? v * dprOf(cv(c)) : v; },
    c2d_get_num: (c, p) => { const v = ctx(c)[okp(NUM, p)]; return DEVICE_PROPS.has(p) ? v / dprOf(cv(c)) : v; },
    c2d_set_str: (c, p, v) => { ctx(c)[okp(STR, p)] = v; },
    c2d_get_str: (c, p) => String(ctx(c)[okp(STR, p)]),
    c2d_set_bool: (c, p, v) => { ctx(c)[okp(BOOL, p)] = !!v; },
    c2d_get_bool: (c, p) => !!ctx(c)[okp(BOOL, p)],
    c2d_set_fill_gradient: (c, g) => { ctx(c).fillStyle = grad(g); },
    c2d_set_stroke_gradient: (c, g) => { ctx(c).strokeStyle = grad(g); },
    c2d_set_fill_pattern: (c, p) => { ctx(c).fillStyle = of(p, CanvasPattern, 'a pattern'); },
    c2d_set_stroke_pattern: (c, p) => { ctx(c).strokeStyle = of(p, CanvasPattern, 'a pattern'); },
    c2d_set_line_dash: (c, csv) => { ctx(c).setLineDash(csv === '' ? [] : csv.split(',').map(Number)); },
    c2d_get_line_dash: (c) => ctx(c).getLineDash().join(','),
    // rectangles
    c2d_clear_rect: (c, x, y, w, h) => { ctx(c).clearRect(x, y, w, h); },
    c2d_fill_rect: (c, x, y, w, h) => { ctx(c).fillRect(x, y, w, h); },
    c2d_stroke_rect: (c, x, y, w, h) => { ctx(c).strokeRect(x, y, w, h); },
    // paths: the first argument is a canvas (its current path) or a Path2D handle
    c2d_begin_path: (c) => { ctx(c).beginPath(); },
    c2d_close_path: (t) => { pathOf(t).closePath(); },
    c2d_move_to: (t, x, y) => { pathOf(t).moveTo(x, y); },
    c2d_line_to: (t, x, y) => { pathOf(t).lineTo(x, y); },
    c2d_bezier_to: (t, a, b, c1, d, e, f) => { pathOf(t).bezierCurveTo(a, b, c1, d, e, f); },
    c2d_quad_to: (t, a, b, c1, d) => { pathOf(t).quadraticCurveTo(a, b, c1, d); },
    c2d_arc: (t, x, y, r, a0, a1, ccw) => { pathOf(t).arc(x, y, r, a0, a1, !!ccw); },
    c2d_arc_to: (t, x1, y1, x2, y2, r) => { pathOf(t).arcTo(x1, y1, x2, y2, r); },
    c2d_ellipse: (t, x, y, rx, ry, rot, a0, a1, ccw) => { pathOf(t).ellipse(x, y, rx, ry, rot, a0, a1, !!ccw); },
    c2d_rect: (t, x, y, w, h) => { pathOf(t).rect(x, y, w, h); },
    c2d_round_rect: (t, x, y, w, h, r) => { pathOf(t).roundRect(x, y, w, h, r); },
    c2d_fill: (c, r) => { ctx(c).fill(rule(r)); },
    c2d_stroke: (c) => { ctx(c).stroke(); },
    c2d_clip: (c, r) => { ctx(c).clip(rule(r)); },
    c2d_fill_path: (c, p, r) => { ctx(c).fill(of(p, Path2D, 'a path'), rule(r)); },
    c2d_stroke_path: (c, p) => { ctx(c).stroke(of(p, Path2D, 'a path')); },
    c2d_clip_path: (c, p, r) => { ctx(c).clip(of(p, Path2D, 'a path'), rule(r)); },
    c2d_in_path: (c, x, y, r) => ctx(c).isPointInPath(x, y, rule(r)),
    c2d_in_path_p: (c, p, x, y, r) => ctx(c).isPointInPath(of(p, Path2D, 'a path'), x, y, rule(r)),
    c2d_in_stroke: (c, x, y) => ctx(c).isPointInStroke(x, y),
    c2d_in_stroke_p: (c, p, x, y) => ctx(c).isPointInStroke(of(p, Path2D, 'a path'), x, y),
    c2d_path_new: () => keep(new Path2D()),
    c2d_path_from_svg: (d) => keep(new Path2D(d)),
    c2d_path_add: (p, q, a, b, c1, d, e, f) => { of(p, Path2D, 'a path').addPath(of(q, Path2D, 'a path'), new DOMMatrix([a, b, c1, d, e, f])); },
    // text
    c2d_fill_text: (c, s, x, y, maxw) => { const k = ctx(c); if (maxw < 0) k.fillText(s, x, y); else k.fillText(s, x, y, maxw); },
    c2d_stroke_text: (c, s, x, y, maxw) => { const k = ctx(c); if (maxw < 0) k.strokeText(s, x, y); else k.strokeText(s, x, y, maxw); },
    c2d_measure: (c, s) => { const k = ctx(c); k.$m = k.measureText(s); return k.$m.width; },
    c2d_metric: (c, name) => { const k = ctx(c); if (!k.$m) bad('c2d_metric before c2d_measure'); if (!METRICS.includes(name)) bad(`unknown metric '${name}'`); return k.$m[name] ?? 0; },
    // gradients and patterns
    c2d_linear_gradient: (c, x0, y0, x1, y1) => keep(ctx(c).createLinearGradient(x0, y0, x1, y1)),
    c2d_radial_gradient: (c, x0, y0, r0, x1, y1, r1) => keep(ctx(c).createRadialGradient(x0, y0, r0, x1, y1, r1)),
    c2d_conic_gradient: (c, a, x, y) => keep(ctx(c).createConicGradient(a, x, y)),
    c2d_gradient_stop: (g, off, css) => { grad(g).addColorStop(off, css); },
    // A pattern's tile is a canvas, so it is ratio times its logical size; the 1/ratio lives on the
    // pattern's transform, and a program's own transform composes with it (post-multiplied), so both
    // orders - transform before the pattern is assigned and after - give the same result.
    c2d_pattern: (c, src, rep) => {
      const pat = ctx(c).createPattern(el(src), rep);
      const r = dprOf(el(src));
      // the ratio rides on the pattern object: the handle a program holds is a number, and a number
      // is not a key a WeakMap takes.
      if (pat) { pat.$c2r = r; pat.setTransform(new DOMMatrix().scale(1 / r)); }
      return keep(pat);
    },
    c2d_pattern_transform: (p, a, b, c1, d, e, f) => {
      const o = of(p, CanvasPattern, 'a pattern');
      const r = o.$c2r ?? ratio();
      o.setTransform(new DOMMatrix([a, b, c1, d, e, f]).scale(1 / r));
    },
    // images
    c2d_image_load: (url) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onerror = () => { i.$failed = true; }; i.src = url; return keep(i); },
    c2d_image_from_bytes: (b, mime) => { const i = new Image(); const u = URL.createObjectURL(new Blob([b], { type: mime })); i.$objUrl = u; i.onerror = () => { i.$failed = true; }; i.src = u; return keep(i); },
    c2d_image_ready: (h) => { const i = el(h); return i instanceof HTMLImageElement ? !!(i.complete && i.naturalWidth > 0) : true; },
    c2d_image_failed: (h) => !!el(h).$failed,
    // The stopped check keeps a load that finishes after a page Restart from calling the old
    // program's handler (c2d_stop cannot take the listener off: the Image is not tracked).
    c2d_image_on_load: (h, f) => { const i = of(h, HTMLImageElement, 'an image'); const g = guard(() => { if (!stopped) f(); }); if (i.complete && i.naturalWidth > 0) g(); else i.addEventListener('load', g); },
    // The LOGICAL size: a program lays out in logical pixels, so the number it gets back is the one
    // it can draw with. The bitmap's pixels are device pixels (see intrinsicOf above).
    c2d_image_width: (h) => { const i = el(h); return intrinsicOf(i)[0] / ratio(); },
    c2d_image_height: (h) => { const i = el(h); return intrinsicOf(i)[1] / ratio(); },
    // The whole bitmap at its LOGICAL size, at a logical (x, y). The bitmap is device-sized, so
    // drawing it at its pixel size would cover pixel-size logical pixels - twice the picture at 2x.
    // The ratio is the TARGET canvas's, the same one its transform carries. A caller that wants an
    // explicit logical size says so with draw_image_scaled.
    c2d_draw_image: (c, s, x, y) => { const o = el(s), [w, h] = intrinsicOf(o); ctx(c).drawImage(o, x, y, toLogical(c, w), toLogical(c, h)); },
    // x, y, w, h are logical already: the context's transform scales them.
    c2d_draw_image_scaled: (c, s, x, y, w, h) => { ctx(c).drawImage(el(s), x, y, w, h); },
    // The source rectangle is LOGICAL too, so it is multiplied by the ratio to name source pixels;
    // the destination rectangle is logical and the transform scales it. One rule for the whole
    // image API: every number a program passes or reads is logical.
    c2d_draw_image_sub: (c, s, sx, sy, sw, sh, dx, dy, dw, dh) => { const r = dprOf(cv(c)); ctx(c).drawImage(el(s), sx * r, sy * r, sw * r, sh * r, dx, dy, dw, dh); },
    c2d_to_data_url: (c, type, q) => cv(c).toDataURL(type, q),
    // pixels
    c2d_get_image_data: (c, x, y, w, h) => { idataAllocs += 1; return keep(ctx(c).getImageData(x, y, w, h)); },
    c2d_image_data_new: (w, h) => { idataAllocs += 1; return keep(new ImageData(w, h)); },
    // Refill an ImageData that already exists from the canvas. Same pixels as getImageData and no
    // new object, which is what lets a sink hold one buffer across frames.
    c2d_get_image_data_into: (c, d, x, y) => { const img = idata(d); const cur = ctx(c).getImageData(x, y, img.width, img.height); img.data.set(cur.data); },
    c2d_image_data_allocs: () => idataAllocs,
    c2d_image_data_width: (d) => idata(d).width,
    c2d_image_data_height: (d) => idata(d).height,
    c2d_pixel: (d, x, y) => { const m = idata(d); if (x < 0 || y < 0 || x >= m.width || y >= m.height) bad('pixel out of range'); const i = (y * m.width + x) * 4, p = m.data; return ((p[i] * 16777216) + (p[i + 1] << 16) + (p[i + 2] << 8) + p[i + 3]) >>> 0; },
    c2d_set_pixel: (d, x, y, v) => { const m = idata(d); if (x < 0 || y < 0 || x >= m.width || y >= m.height) bad('pixel out of range'); const i = (y * m.width + x) * 4, p = m.data; p[i] = v >>> 24; p[i + 1] = (v >>> 16) & 255; p[i + 2] = (v >>> 8) & 255; p[i + 3] = v & 255; },
    c2d_image_data_bytes: (d) => new Uint8Array(idata(d).data),
    c2d_image_data_set_bytes: (d, b) => { const m = idata(d); if (b.length !== m.data.length) bad(`expected ${m.data.length} bytes, got ${b.length}`); m.data.set(b); },
    c2d_put_image_data: (c, d, x, y) => { ctx(c).putImageData(idata(d), x, y); },
    c2d_put_image_data_dirty: (c, d, x, y, sx, sy, sw, sh) => { ctx(c).putImageData(idata(d), x, y, sx, sy, sw, sh); },
    // fonts
    c2d_font_load: (family, url) => {
      const f = new FontFace(family, `url(${JSON.stringify(url)})`);
      f.$state = 'loading';
      // After a page Restart the install is stopped: the font may still finish loading, but the
      // old program's c2d_font_on_load handlers must not fire (it also stays out of doc.fonts).
      f.load().then(() => { if (stopped) return; doc.fonts.add(f); f.$state = 'loaded'; (f.$cbs || []).forEach((g) => g()); }, () => { f.$state = 'error'; });
      return keep(f);
    },
    c2d_font_status: (h) => of(h, FontFace, 'a font').$state,
    c2d_font_on_load: (h, f) => { const o = of(h, FontFace, 'a font'); const g = guard(() => { if (!stopped) f(); }); if (o.$state === 'loaded') g(); else (o.$cbs ??= []).push(g); },
    c2d_fonts_ready: () => doc.fonts.status === 'loaded',
    // events and animation
    c2d_on: (c, name, f) => {
      const n = el(c), tgt = name.startsWith('key') ? doc : n;
      // THE POINTER ARRIVES IN THE PROGRAM'S UNIT. (clientX - rect.left) is CSS pixels, and a canvas's
      // CSS box is the logical width (style.width is set to it), so the only correction is the box's
      // own scale: maxWidth:100% can shrink a canvas, and then one CSS pixel is more than one logical
      // pixel. $c2w is the LOGICAL width; canvas.width is the backing store, and using it here put the
      // ratio into every hit test - a tap at logical 100 arrived as 200 at ratio 2, 300 at 3.
      const at = (css, start, box, logical) => (box > 0 && Number.isFinite(css) ? (css - start) * (logical / box) : 0);
      const handler = guard((ev) => {
        const r = n.getBoundingClientRect ? n.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        evs.set(c, { x: at(ev.clientX, r.left, r.width, n.$c2w ?? 0), y: at(ev.clientY, r.top, r.height, n.$c2h ?? 0), button: ev.button ?? 0, buttons: ev.buttons ?? 0, dx: ev.deltaX ?? 0, dy: ev.deltaY ?? 0, key: ev.key ?? '', code: ev.code ?? '', shift: !!ev.shiftKey, ctrl: !!ev.ctrlKey, alt: !!ev.altKey, meta: !!ev.metaKey });
        if (name === 'wheel' || name === 'touchstart') ev.preventDefault();
        f();
      });
      tgt.addEventListener(name, handler, name === 'wheel' ? { passive: false } : undefined);
      let a = listeners.get(c); if (!a) listeners.set(c, (a = [])); a.push([tgt, name, handler]);
    },
    c2d_ev_num: (c, k) => { const e = evs.get(c); const v = e ? e[k] : 0; return typeof v === 'number' ? v : v ? 1 : 0; },
    c2d_ev_str: (c, k) => { const e = evs.get(c); const v = e ? e[k] : ''; return typeof v === 'string' ? v : String(v ?? ''); },
    c2d_raf: (f) => globalThis.requestAnimationFrame(guard((t) => { if (stopped) return; f(t); })),
    c2d_cancel_raf: (id) => { globalThis.cancelAnimationFrame(id); },
    c2d_now: () => performance.now(),
  });
}

// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// wasm: the native-rendering surface. A software rasterizer written in Ruu draws into one
// framebuffer of RGBA8 pixels; the host (the html page) only blits it and sends input events.
// It also keeps state between calls of exported functions, because a Ruu program has no
// module-level variables: state slots (int64 and float64) and int64 arrays.
//
// This is the interpreter's version, over a plain byte array, so a rasterizer can be
// developed and checked with `ruu run` by hashing the buffer (fb_hash). The wasm and llvm
// backends implement the same functions in the C runtime, with the same arithmetic.
//
// Pixels are uint32 values 0xRRGGBBAA. The framebuffer holds the bytes R, G, B, A in that
// order, which is what a canvas ImageData expects.

import { int64 } from './values.js';
import { Trap } from '../compiler/interpreter/errors.js';

const STATE_SLOTS = 4096;
const MAX_ARRAYS = 1024;
const MAX_PIXELS = 1 << 24;

export function register(reg) {
  let fb = null, w = 0, h = 0;
  const si = new BigInt64Array(STATE_SLOTS);
  const sf = new Float64Array(STATE_SLOTS);
  const arrays = [];
  const n = (v, what) => Number(int64(v, 'std::bad_arg', what));
  const px = (v) => {
    const x = int64(v, 'std::bad_arg', 'pixel');
    if (x < 0n || x > 0xffffffffn) throw new Trap('wasm', 'a pixel must be a uint32');
    return Number(x);
  };
  const need = () => { if (!fb) throw new Trap('wasm', 'call wasm::fb_init first'); };
  const slot = (v) => {
    const i = n(v, 'slot');
    if (i < 0 || i >= STATE_SLOTS) throw new Trap('wasm', 'state slot is outside 0..4095');
    return i;
  };
  const arr = (hd) => {
    const i = n(hd, 'array handle');
    if (i < 0 || i >= arrays.length) throw new Trap('wasm', 'array handle is not a live array');
    return arrays[i];
  };
  const aidx = (a, iv) => {
    const i = n(iv, 'index');
    if (i < 0 || i >= a.length) throw new Trap('wasm', 'array index is out of range');
    return i;
  };
  const put = (o, r, g, b, a) => { fb[o] = r; fb[o + 1] = g; fb[o + 2] = b; fb[o + 3] = a; };
  // The framebuffer is a TABLE of surfaces, exactly as the C runtime has it: id 0 is the geometry
  // surface fb_init has always meant, fb_new adds one, fb_use makes one current, fb_present names
  // the one the page shows. fb/w/h above are the CURRENT surface's, so nothing that draws changed.
  const surfaces = [{ data: null, w: 0, h: 0, live: false }];
  let cur = 0;
  let show = 0;
  const saveCur = () => { surfaces[cur].data = fb; surfaces[cur].w = w; surfaces[cur].h = h; };
  const loadCur = (id) => { fb = surfaces[id].data; w = surfaces[id].w; h = surfaces[id].h; };
  const live = (id) => id >= 0 && id < surfaces.length && surfaces[id].live;
  const gone = (id, what) => { throw new Trap('wasm', `wasm::${what}: surface ${id} is not live - it was freed, or it was never made`); };

  reg.define('wasm::fb_init', 2, (wv, hv) => {
    const nw = n(wv, 'width'), nh = n(hv, 'height');
    if (nw < 1 || nh < 1 || nw * nh > MAX_PIXELS) throw new Trap('wasm', 'the framebuffer must be 1..16777216 pixels');
    saveCur();
    cur = 0;
    w = nw; h = nh; fb = new Uint8Array(nw * nh * 4);
    surfaces[0] = { data: fb, w: nw, h: nh, live: true };
    show = 0;
    return null;
  });
  // A new surface from a free slot when there is one, from a grown table otherwise. A freed slot
  // keeps its buffer, so a later fb_new of the same size does not allocate a second one.
  reg.define('wasm::fb_new', 2, (wv, hv) => {
    const nw = n(wv, 'width'), nh = n(hv, 'height');
    if (nw < 1 || nh < 1 || nw * nh > MAX_PIXELS) throw new Trap('wasm', 'a surface must be 1..16777216 pixels');
    let id = -1;
    for (let i = 1; i < surfaces.length; i++) if (!surfaces[i].live) { id = i; break; }
    if (id < 0) { id = surfaces.length < 2 ? 1 : surfaces.length; surfaces.push({ data: null, w: 0, h: 0, live: false }); }
    const s = surfaces[id];
    if (!s.data || nw * nh * 4 > s.data.length) s.data = new Uint8Array(nw * nh * 4);
    s.data.fill(0);
    s.w = nw; s.h = nh; s.live = true;
    return BigInt(id);
  });
  reg.define('wasm::fb_use', 1, (idv) => {
    const id = n(idv, 'surface');
    saveCur();
    if (id !== 0 && !live(id)) gone(id, 'fb_use');
    cur = id;
    loadCur(id);
    return null;
  });
  reg.define('wasm::fb_free', 1, (idv) => {
    const id = n(idv, 'surface');
    if (id === 0) throw new Trap('wasm', 'wasm::fb_free: surface 0 is the geometry surface wasm::fb_init means, and it cannot be freed');
    if (!live(id)) gone(id, 'fb_free');
    if (id === cur) throw new Trap('wasm', 'wasm::fb_free: that surface is the one the fb_* calls draw into; wasm::fb_use another surface first');
    if (id === show) throw new Trap('wasm', 'wasm::fb_free: that surface is the one being presented; present another surface first');
    surfaces[id].live = false;
    return null;
  });
  // Presenting a surface that is not live is a located trap, not a fallback: a quiet fallback would
  // show a surface the program did not ask for and report success.
  reg.define('wasm::fb_present', 1, (idv) => {
    const id = n(idv, 'surface');
    if (!live(id)) gone(id, 'fb_present');
    show = id;
    return null;
  });
  reg.define('wasm::fb_count', 0, () => BigInt(surfaces.filter((s) => s.live).length));
  // The interpreter has no linear memory, so every pointer is 0 here - the same as wasm::fb_ptr.
  reg.define('wasm::fb_presented_ptr', 0, () => 0n);
  reg.define('wasm::fb_presented_width', 0, () => BigInt(live(show) ? surfaces[show].w : 0));
  reg.define('wasm::fb_presented_height', 0, () => BigInt(live(show) ? surfaces[show].h : 0));
  reg.define('wasm::fb_bytes', 0, () => BigInt(surfaces.reduce((t, s) => t + (s.live && s.data ? s.data.length : 0), 0)));
  reg.define('wasm::fb_width', 0, () => BigInt(w));
  reg.define('wasm::fb_height', 0, () => BigInt(h));
  // The address in linear memory. The interpreter has no linear memory, so it is 0.
  reg.define('wasm::fb_ptr', 0, () => 0n);
  reg.define('wasm::fb_set', 3, (xv, yv, c) => {
    need();
    const x = n(xv, 'x'), y = n(yv, 'y'), v = px(c);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    put((y * w + x) * 4, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    return null;
  });
  reg.define('wasm::fb_get', 2, (xv, yv) => {
    need();
    const x = n(xv, 'x'), y = n(yv, 'y');
    if (x < 0 || y < 0 || x >= w || y >= h) return 0n;
    const o = (y * w + x) * 4;
    return BigInt(((fb[o] << 24) | (fb[o + 1] << 16) | (fb[o + 2] << 8) | fb[o + 3]) >>> 0);
  });
  reg.define('wasm::fb_fill', 1, (c) => {
    need();
    const v = px(c);
    for (let o = 0; o < fb.length; o += 4) put(o, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    return null;
  });
  reg.define('wasm::fb_rect', 5, (xv, yv, wv, hv, c) => {
    need();
    let x0 = n(xv, 'x'), y0 = n(yv, 'y'), x1 = x0 + n(wv, 'w'), y1 = y0 + n(hv, 'h');
    const v = px(c);
    x0 = Math.max(x0, 0); y0 = Math.max(y0, 0); x1 = Math.min(x1, w); y1 = Math.min(y1, h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) put((y * w + x) * 4, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
    return null;
  });
  // Source-over blend of 0xRRGGBBAA onto the pixel, in integer arithmetic.
  reg.define('wasm::fb_blend', 3, (xv, yv, c) => {
    need();
    const x = n(xv, 'x'), y = n(yv, 'y'), v = px(c);
    if (x < 0 || y < 0 || x >= w || y >= h) return null;
    const a = v & 255, o = (y * w + x) * 4;
    const mix = (s, d) => Math.floor((s * a + d * (255 - a) + 127) / 255);
    const r = mix((v >>> 24) & 255, fb[o]), g = mix((v >>> 16) & 255, fb[o + 1]), b = mix((v >>> 8) & 255, fb[o + 2]);
    const al = a + Math.floor((fb[o + 3] * (255 - a) + 127) / 255);
    put(o, r, g, b, al);
    return null;
  });
  // FNV-1a over width, height and the pixel bytes, as a signed int64: a cheap way to check
  // a picture without looking at it.
  reg.define('wasm::fb_hash', 0, () => {
    need();
    let hash = 0xcbf29ce484222325n;
    const P = 0x100000001b3n, M = (1n << 64n) - 1n;
    const feed = (b) => { hash = ((hash ^ BigInt(b)) * P) & M; };
    for (let i = 0; i < 4; i++) feed((w >>> (8 * i)) & 255);
    for (let i = 0; i < 4; i++) feed((h >>> (8 * i)) & 255);
    for (let i = 0; i < fb.length; i++) feed(fb[i]);
    return BigInt.asIntN(64, hash);
  });

  reg.define('wasm::state_i', 1, (s) => si[slot(s)]);
  reg.define('wasm::state_set_i', 2, (s, v) => { si[slot(s)] = int64(v); return null; });
  reg.define('wasm::state_f', 1, (s) => sf[slot(s)]);
  reg.define('wasm::state_set_f', 2, (s, v) => {
    if (typeof v !== 'number') throw new Trap('wasm', 'value must be a float64');
    sf[slot(s)] = v;
    return null;
  });

  reg.define('wasm::arr_new', 1, (len) => {
    const l = n(len, 'length');
    if (l < 0 || l > (1 << 24)) throw new Trap('wasm', 'an array holds 0..16777216 values');
    if (arrays.length >= MAX_ARRAYS) throw new Trap('wasm', 'at most 1024 arrays');
    arrays.push(new BigInt64Array(l));
    return BigInt(arrays.length - 1);
  });
  reg.define('wasm::arr_len', 1, (hd) => BigInt(arr(hd).length));
  reg.define('wasm::arr_get', 2, (hd, i) => { const a = arr(hd); return a[aidx(a, i)]; });
  reg.define('wasm::arr_set', 3, (hd, i, v) => { const a = arr(hd); a[aidx(a, i)] = int64(v); return null; });
}

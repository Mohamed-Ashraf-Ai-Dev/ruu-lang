// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The browser side of the gfx seam: the nine ruu_gfx_* functions engine/gpu/gfx.ruu calls through
// `extern "C"`, as host functions a web build can reach with `extern "js"`. One implementation serves
// both web backends - the js backend binds these on globalThis.ruuHost, and wasm_host.js turns the same
// names into wasm imports - so the wasm and web-canvas targets are one seam with two spellings, not two
// seams.
//
// WHAT IT IS PORTED FROM, and it is the whole point of this file that it is a port and not a re-design:
// fb/shim_env.c, functions ruu_gfx_fb_init, ruu_gfx_fb_new_canvas, ruu_gfx_fb_use, ruu_gfx_fb_fill,
// ruu_gfx_fb_get, ruu_gfx_fb_set, ruu_gfx_fb_rect, ruu_gfx_fb_blend_span and ruu_gfx_blit_rect_filtered
// plus the blit_rect_impl behind the last one. A surface is an RGBA byte buffer, a width, a height and a
// clip; a pixel is 0xRRGGBBAA; the blend is ruu_mix_channel's encoded arithmetic, exactly.
//
// THE PRESENT'S COLOUR RULE, written down because the native flag's name hides it: the `linear` argument
// selects BILINEAR (1) against NEAREST (0). It does not select linear light - ruu_gfx_blit_rect_impl
// interpolates encoded 8-bit bytes with no linearisation anywhere - so the present mixes in encoded
// space and this port does the same. gfx's own canvas-to-canvas filtered blit is the one that mixes in
// linear light, through its lin_of/enc_of tables; the two are different rules and only one of them is
// the present.
//
// NOT PORTED, because gfx does not call them: the other sixty functions in shim_env.c (gl, blur,
// gradients, images, fringe, tris). A caller that needs one adds it here with the same rule.
export function installGfxHost(host, opts = {}) {
  const surfW = opts.surfaceW ?? 64, surfH = opts.surfaceH ?? 48;
  const surf = new Uint8ClampedArray(surfW * surfH * 4);   // the presented surface, like the shim's s_surf
  const px = [];                                            // surface id -> Uint8ClampedArray, 1-based
  const pw = [], ph = [];
  let cur = 0;                                              // the selected surface id, 0 = none
  const view = (id) => (id >= 1 && px[id - 1] ? { p: px[id - 1], w: pw[id - 1], h: ph[id - 1] } : null);

  // int64 ARRIVES AS A BigInt on the wasm backend and as a number on the js one (wasm_host.js's ABI
  // table says so), and every one of these functions takes int64, so every argument crosses here. A
  // value that stayed a BigInt would throw on the first bit operation - which is how this was found.
  const n = (x) => (typeof x === 'bigint' ? Number(x) : x);

  // ruu_mix_channel: encoded, rounded - (s*a + d*(255-a) + 127) / 255
  const mix = (s, d, a) => ((s & 255) * a + (d & 255) * (255 - a) + 127) / 255 | 0;

  const api = {
    gfx_fb_init: (w, h) => {
      w = n(w); h = n(h);
      if (w <= 0 || h <= 0) return 0;
      px[0] = new Uint8ClampedArray(w * h * 4); pw[0] = w; ph[0] = h;
      cur = 1;
      return 1;
    },
    gfx_fb_new_canvas: (w, h) => {
      w = n(w); h = n(h);
      if (w <= 0 || h <= 0) return 0;
      let id = 0;
      for (let i = 0; i < px.length; i++) if (!px[i]) { id = i + 1; break; }
      if (!id) id = px.length + 1;
      px[id - 1] = new Uint8ClampedArray(w * h * 4); pw[id - 1] = w; ph[id - 1] = h;
      cur = id;
      return id;
    },
    gfx_fb_use: (id) => { const v = view(n(id)); if (v) cur = n(id); },
    gfx_fb_fill: (v) => {
      v = n(v);
      const s = view(cur); if (!s) return;
      const r = (v >> 24) & 255, g = (v >> 16) & 255, b = (v >> 8) & 255, a = v & 255;
      for (let i = 0; i < s.p.length; i += 4) { s.p[i] = r; s.p[i + 1] = g; s.p[i + 2] = b; s.p[i + 3] = a; }
    },
    gfx_fb_get: (x, y) => {
      const s = view(cur); x = n(x); y = n(y);
      if (!s || x < 0 || y < 0 || x >= s.w || y >= s.h) return 0;
      const i = (y * s.w + x) * 4;
      return ((s.p[i] << 24) | (s.p[i + 1] << 16) | (s.p[i + 2] << 8) | s.p[i + 3]) >>> 0;
    },
    gfx_fb_set: (x, y, v) => {
      const s = view(cur); x = n(x); y = n(y); v = n(v);
      if (!s || x < 0 || y < 0 || x >= s.w || y >= s.h) return;
      const i = (y * s.w + x) * 4;
      s.p[i] = (v >> 24) & 255; s.p[i + 1] = (v >> 16) & 255; s.p[i + 2] = (v >> 8) & 255; s.p[i + 3] = v & 255;
    },
    gfx_fb_rect: (x, y, w, h, v) => {
      const s = view(cur); if (!s) return;
      x = n(x); y = n(y); w = n(w); h = n(h); v = n(v);
      if (x < 0) { w += x; x = 0; }
      if (y < 0) { h += y; y = 0; }
      if (x + w > s.w) w = s.w - x;
      if (y + h > s.h) h = s.h - y;
      if (w <= 0 || h <= 0) return;
      const r = (v >> 24) & 255, g = (v >> 16) & 255, b = (v >> 8) & 255, a = v & 255;
      for (let row = y; row < y + h; row++) {
        for (let i = (row * s.w + x) * 4, n = 0; n < w; n++, i += 4) { s.p[i] = r; s.p[i + 1] = g; s.p[i + 2] = b; s.p[i + 3] = a; }
      }
    },
    gfx_fb_blend_span: (x, y, len, v) => {
      const s = view(cur); if (!s) return;
      x = n(x); y = n(y); len = n(len); v = n(v);
      if (len <= 0 || y < 0 || y >= s.h) return;
      if (x < 0) { len += x; x = 0; }
      if (x + len > s.w) len = s.w - x;
      if (len <= 0) return;
      const a = v & 255;
      if (a === 0) return;
      const r = (v >> 24) & 255, g = (v >> 16) & 255, b = (v >> 8) & 255;
      for (let i = (y * s.w + x) * 4, n = 0; n < len; n++, i += 4) {
        if (a >= 255) { s.p[i] = r; s.p[i + 1] = g; s.p[i + 2] = b; s.p[i + 3] = 255; continue; }
        s.p[i] = mix(r, s.p[i], a); s.p[i + 1] = mix(g, s.p[i + 1], a); s.p[i + 2] = mix(b, s.p[i + 2], a); s.p[i + 3] = 255;
      }
    },
    // the present: the selected surface, scaled into the presented surface. nearest (linear=0) or
    // bilinear on encoded bytes (linear=1), alpha forced opaque, exactly as blit_rect_impl does.
    gfx_blit_rect_filtered: (x, y, dw, dh, linear) => {
      const s = view(cur);
      x = n(x); y = n(y); dw = n(dw); dh = n(dh); linear = n(linear);
      if (!s || dw <= 0 || dh <= 0) return 0;
      for (let r = 0; r < dh; r++) {
        const dy = y + r; if (dy < 0 || dy >= surfH) continue;
        for (let c = 0; c < dw; c++) {
          const dx = x + c; if (dx < 0 || dx >= surfW) continue;
          const d = (dy * surfW + dx) * 4;
          if (!linear) {
            const sy = (r * s.h) / dh | 0, sx = (c * s.w) / dw | 0;
            if (sy < 0 || sy >= s.h || sx < 0 || sx >= s.w) continue;
            const i = (sy * s.w + sx) * 4;
            surf[d] = s.p[i]; surf[d + 1] = s.p[i + 1]; surf[d + 2] = s.p[i + 2]; surf[d + 3] = 255;
            continue;
          }
          const fx = Math.floor(((2 * c + 1) * s.w * 32768) / dw - 32768);
          const fy = Math.floor(((2 * r + 1) * s.h * 32768) / dh - 32768);
          let x0 = fx >> 16, y0 = fy >> 16, wx = fx & 0xffff, wy = fy & 0xffff;
          if (x0 < 0) { x0 = 0; wx = 0; }
          if (y0 < 0) { y0 = 0; wy = 0; }
          let x1 = x0 + 1, y1 = y0 + 1;
          if (x1 >= s.w) { x1 = s.w - 1; x0 = s.w - 1; wx = 0; }
          if (y1 >= s.h) { y1 = s.h - 1; y0 = s.h - 1; wy = 0; }
          const i00 = (y0 * s.w + x0) * 4, i10 = (y0 * s.w + x1) * 4, i01 = (y1 * s.w + x0) * 4, i11 = (y1 * s.w + x1) * 4;
          for (let k = 0; k < 3; k++) {
            const top = s.p[i00 + k] * (65536 - wx) + s.p[i10 + k] * wx;
            const bot = s.p[i01 + k] * (65536 - wx) + s.p[i11 + k] * wx;
            // >>> 32 would truncate to 32 bits first and lose the top byte: the sum is up to 2^48, so
            // the shift is a division here, exactly as the C's >> 32 on an int64 is
            surf[d + k] = Math.floor((top * (65536 - wy) + bot * wy) / 4294967296);
          }
          surf[d + 3] = 255;
        }
      }
      return 1;
    },
  };
  for (const k of Object.keys(api)) host[k] = api[k];
  host.$gfxSurface = () => ({ surf, w: surfW, h: surfH });
  return host;
}

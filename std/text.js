// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// text: shape and rasterize text with vendored FreeType + HarfBuzz + SheenBidi. Native on the
// llvm backend; on the js/wasm backends these names exist so programs typecheck and report a
// stable error instead of a missing name. Positions are 26.6 fixed point (divide by 64).
//
//   text::font_load(bytes) -> int64        font handle (> 0), or 0 when the bytes are not a font
//   text::font_glyphs(h) -> int64          glyph count
//   text::font_ascent/descent/height(h, px) -> int64   line metrics, 26.6
//   text::shape(h, px, s) -> int64         shaped run handle: visual order, bidi resolved
//   text::run_len/width/rtl(run) -> int64  glyph count, total advance (26.6), base direction
//   text::run_gid/xadv/xoff/yoff/cluster(run, i) -> int64
//   text::glyph_render(run, i) -> int64    A8 coverage bitmap handle
//   text::bm_w/h/left/top(bm) -> int64     pixels; top is baseline-to-bitmap-top, positive up
//   text::bm_px(bm, x, y) -> int64         coverage 0..255
//   text::font_free/run_free/bm_free(h)    release
import { BadArg, safe } from './values.js';

const native = () => { throw new BadArg('text::unsupported_backend', 'text:: needs the llvm backend (FreeType + HarfBuzz + SheenBidi are native there)'); };

export function register(reg) {
  reg.define('text::font_load', 1, safe(native));
  reg.define('text::font_glyphs', 1, safe(native));
  reg.define('text::font_ascent', 2, safe(native));
  reg.define('text::font_descent', 2, safe(native));
  reg.define('text::font_height', 2, safe(native));
  reg.define('text::shape', 3, safe(native));
  reg.define('text::run_len', 1, safe(native));
  reg.define('text::run_width', 1, safe(native));
  reg.define('text::run_rtl', 1, safe(native));
  reg.define('text::run_gid', 2, safe(native));
  reg.define('text::run_xadv', 2, safe(native));
  reg.define('text::run_xoff', 2, safe(native));
  reg.define('text::run_yoff', 2, safe(native));
  reg.define('text::run_cluster', 2, safe(native));
  reg.define('text::glyph_render', 2, safe(native));
  reg.define('text::bm_w', 1, safe(native));
  reg.define('text::bm_h', 1, safe(native));
  reg.define('text::bm_left', 1, safe(native));
  reg.define('text::bm_top', 1, safe(native));
  reg.define('text::bm_px', 3, safe(native));
  reg.define('text::font_free', 1, safe(native));
  reg.define('text::run_free', 1, safe(native));
  reg.define('text::bm_free', 1, safe(native));
}

// The functions this module cannot serve on the interpreter or the js backend, and why. ONE
// place for the sentence: the run-time trap and the build refusal both read this list, so the
// two cannot drift apart.
export const UNAVAILABLE_REASON = "FreeType + HarfBuzz + SheenBidi are native to the llvm backend";
export const UNAVAILABLE = ['text::bm_free', 'text::bm_h', 'text::bm_left', 'text::bm_px', 'text::bm_top', 'text::bm_w', 'text::font_ascent', 'text::font_descent', 'text::font_free', 'text::font_glyphs', 'text::font_height', 'text::font_load', 'text::glyph_render', 'text::run_cluster', 'text::run_free', 'text::run_gid', 'text::run_len', 'text::run_rtl', 'text::run_width', 'text::run_xadv', 'text::run_xoff', 'text::run_yoff', 'text::shape'];

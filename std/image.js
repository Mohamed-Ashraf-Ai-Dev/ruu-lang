// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// img: decode PNG/JPEG bytes to pixels. Decoding is native (vendored stb_image in the
// llvm backend); on the js/wasm backends these names exist so programs typecheck and
// report a stable error instead of a missing name.
//
//   img::decode(bytes) -> int64   handle (> 0), or 0 when the bytes are not a PNG/JPEG
//   img::width(h) / img::height(h) -> int64
//   img::px(h, x, y) -> int64     RGBA as r<<24|g<<16|b<<8|a, 0 outside the image
//   img::blit(h, dx, dy, dw, dh) -> int64  draws the image into the gfx framebuffer at (dx, dy),
//                                 scaled (nearest) to dw x dh, alpha blended; 1 = drawn, 0 = no
//                                 such handle or no framebuffer on this target
//   img::blit_rect(px, w, c0, r0, cols, rows, x, y) -> int64
//                                 a visible rectangle of packed RGBA words from a Vec<uint32> at
//                                 (x, y), blended by the same row blend img::blit uses; 1 = drawn
//   img::blit_rect_scaled(px, w, h, dw, dh, c0, r0, cols, rows, x, y) -> int64
//                                 the same for a nearest-neighbour scaled draw, source column
//                                 (c * w) / dw, the rule img::blit uses
//   img::free(h) -> int64         releases the decoded pixels
import { BadArg, safe } from './values.js';

// The functions this module cannot serve on the interpreter or the js backend, and why. ONE
// place for the sentence: the run-time trap and the build refusal both read this list, so the
// two cannot drift apart.
export const UNAVAILABLE_REASON = "stb_image is native there";
export const UNAVAILABLE = ['img::blit', 'img::blit_rect', 'img::blit_rect_scaled', 'img::decode', 'img::free', 'img::height', 'img::px', 'img::width'];

const native = () => { throw new BadArg('img::unsupported_backend', `img::decode needs the llvm backend (${UNAVAILABLE_REASON})`); };


export function register(reg) {
  reg.define('img::decode', 1, safe(native));
  reg.define('img::width', 1, safe(native));
  reg.define('img::height', 1, safe(native));
  reg.define('img::px', 3, safe(native));
  reg.define('img::blit', 5, safe(native));
  reg.define('img::blit_rect', 8, safe(native));
  reg.define('img::blit_rect_scaled', 11, safe(native));
  reg.define('img::free', 1, safe(native));
  reg.define('img::encode_png', 1, safe(native));
  reg.define('img::encode_jpg', 2, safe(native));
}


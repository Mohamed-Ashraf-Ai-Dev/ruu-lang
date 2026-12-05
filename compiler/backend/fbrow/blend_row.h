/* Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
 * The one implementation of the framebuffer row blend behind img::blit. It is a pure function
 * over (framebuffer, size) so the Android runtime (compiler/backend/llvm.js splices this file into
 * ruu_rt.c) and the host framebuffer seam (fb/shim_env.c #includes it) compile the same text:
 * they cannot disagree. Straight-alpha RGBA source row over an RGBA framebuffer, clipped to the
 * framebuffer, same arithmetic as gfx::blend; the result is opaque. Returns 1 when any pixel was
 * written to (so a caller can mark the framebuffer dirty), else 0.
 * Plain C99, no includes beyond stdint.h/stddef.h which the includer already has. */
static int ruu_fb_blend_row_impl(unsigned char* fb, int64_t fw, int64_t fh, int64_t x, int64_t y, int64_t len, const unsigned char* src) {
  if (!fb || len <= 0 || y < 0 || y >= fh) return 0;
  if (x < 0) { src += (size_t)(-x) * 4; len += x; x = 0; }
  if (x + len > fw) len = fw - x;
  if (len <= 0) return 0;
  unsigned char* p = fb + ((size_t)y * (size_t)fw + (size_t)x) * 4;
  for (int64_t i = 0; i < len; i++, p += 4, src += 4) {
    unsigned a = src[3];
    if (a == 0) continue;
    if (a >= 255) { p[0] = src[0]; p[1] = src[1]; p[2] = src[2]; p[3] = 255; continue; }
    p[0] = (unsigned char)((src[0] * a + p[0] * (255 - a) + 127) / 255);
    p[1] = (unsigned char)((src[1] * a + p[1] * (255 - a) + 127) / 255);
    p[2] = (unsigned char)((src[2] * a + p[2] * (255 - a) + 127) / 255);
    p[3] = 255;
  }
  return 1;
}

// host_shim_symbols: every gfx symbol the device env defines that a host program may call has to link
// against the host shim (fb/shim_env.c) as well.
//
// The two bodies drift. ruu_gfx_fb_blend_rect was added to the device env for the row composite and not to
// the shim, and the first thing that noticed was the frame bench failing to build the fill probe in the
// middle of a delivery - the bench could not run at all on the tree that was being shipped. A hand audit
// fixed that once; this file is the property that keeps it fixed.
//
// The check is a LINK, not a grep: each name below is referenced, so a name the shim does not define is an
// undefined symbol in this test instead of a broken build somewhere else. The declarations are placeholders
// for taking addresses only - nothing here is called, so their signatures are deliberately not the real
// ones.
//
// The list is every ruu_gfx_* the device env (compiler/backend/llvm.js) defines, minus the ones that are
// Android-only by nature and must NOT be on the host:
//   auto_present, bind_draw, diag_first_frame, diag_sample, egl_fail, egl_up, frames_presented,
//   hold_first_swap, lock, unlock, now_ms, repaint_give_up, surface_ack, sync, triangle, rect, hash,
//   fb_width, fb_height
// A host program that calls one of those should fail to link, which is the correct answer. When a new
// function is added to the device env, put it in this list unless it is Android-only, and say why in that
// exclusion list if it is.
#include <stdio.h>

extern void ruu_gfx_blit(void);
extern void ruu_gfx_blit_rect(void);
extern void ruu_gfx_blur(void);
extern void ruu_gfx_boottime_ms(void);
extern void ruu_gfx_clear(void);
extern void ruu_gfx_clear_clip(void);
extern void ruu_gfx_fb_blend_rect(void);
extern void ruu_gfx_fb_blend_row(void);
extern void ruu_gfx_fb_blend_span(void);
extern void ruu_gfx_fb_cx(void);
extern void ruu_gfx_fb_cx_enable(void);
extern void ruu_gfx_fb_cx_reset(void);
extern void ruu_gfx_fb_fill(void);
extern void ruu_gfx_fb_get(void);
extern void ruu_gfx_fb_init(void);
extern void ruu_gfx_fb_rect(void);
extern void ruu_gfx_fb_set(void);
extern void ruu_gfx_fill_solid(void);
extern void ruu_gfx_fringe_add(void);
extern void ruu_gfx_fringe_clear(void);
extern void ruu_gfx_fringe_count(void);
extern void ruu_gfx_fringe_draw(void);
extern void ruu_gfx_gl_error(void);
extern void ruu_gfx_grad_linear(void);
extern void ruu_gfx_grad_radial(void);
extern void ruu_gfx_hash_rgb(void);
extern void ruu_gfx_height(void);
extern void ruu_gfx_img_begin(void);
extern void ruu_gfx_img_commit(void);
extern void ruu_gfx_img_draw(void);
extern void ruu_gfx_img_free(void);
extern void ruu_gfx_img_set(void);
extern void ruu_gfx_msaa(void);
extern void ruu_gfx_proc_start_ms(void);
extern void ruu_gfx_read_px(void);
extern void ruu_gfx_ready(void);
extern void ruu_gfx_resolve(void);
extern void ruu_gfx_resolve_present(void);
extern void ruu_gfx_set_clip(void);
extern void ruu_gfx_set_msaa(void);
extern void ruu_gfx_set_resolve(void);
extern void ruu_gfx_set_surface(void);
extern void ruu_gfx_sleep(void);
extern void ruu_gfx_style_tint(void);
extern void ruu_gfx_surface_gen(void);
extern void ruu_gfx_swap(void);
extern void ruu_gfx_tex_bind(void);
extern void ruu_gfx_tex_init(void);
extern void ruu_gfx_tex_set(void);
extern void ruu_gfx_tex_upload(void);
extern void ruu_gfx_tris_add(void);
extern void ruu_gfx_tris_add_uv(void);
extern void ruu_gfx_tris_clear(void);
extern void ruu_gfx_tris_count(void);
extern void ruu_gfx_tris_draw(void);
extern void ruu_gfx_vsync(void);
extern void ruu_gfx_width(void);

static void* const symbols[] = {
  (void*)ruu_gfx_blit,
  (void*)ruu_gfx_blit_rect,
  (void*)ruu_gfx_blur,
  (void*)ruu_gfx_boottime_ms,
  (void*)ruu_gfx_clear,
  (void*)ruu_gfx_clear_clip,
  (void*)ruu_gfx_fb_blend_rect,
  (void*)ruu_gfx_fb_blend_row,
  (void*)ruu_gfx_fb_blend_span,
  (void*)ruu_gfx_fb_cx,
  (void*)ruu_gfx_fb_cx_enable,
  (void*)ruu_gfx_fb_cx_reset,
  (void*)ruu_gfx_fb_fill,
  (void*)ruu_gfx_fb_get,
  (void*)ruu_gfx_fb_init,
  (void*)ruu_gfx_fb_rect,
  (void*)ruu_gfx_fb_set,
  (void*)ruu_gfx_fill_solid,
  (void*)ruu_gfx_fringe_add,
  (void*)ruu_gfx_fringe_clear,
  (void*)ruu_gfx_fringe_count,
  (void*)ruu_gfx_fringe_draw,
  (void*)ruu_gfx_gl_error,
  (void*)ruu_gfx_grad_linear,
  (void*)ruu_gfx_grad_radial,
  (void*)ruu_gfx_hash_rgb,
  (void*)ruu_gfx_height,
  (void*)ruu_gfx_img_begin,
  (void*)ruu_gfx_img_commit,
  (void*)ruu_gfx_img_draw,
  (void*)ruu_gfx_img_free,
  (void*)ruu_gfx_img_set,
  (void*)ruu_gfx_msaa,
  (void*)ruu_gfx_proc_start_ms,
  (void*)ruu_gfx_read_px,
  (void*)ruu_gfx_ready,
  (void*)ruu_gfx_resolve,
  (void*)ruu_gfx_resolve_present,
  (void*)ruu_gfx_set_clip,
  (void*)ruu_gfx_set_msaa,
  (void*)ruu_gfx_set_resolve,
  (void*)ruu_gfx_set_surface,
  (void*)ruu_gfx_sleep,
  (void*)ruu_gfx_style_tint,
  (void*)ruu_gfx_surface_gen,
  (void*)ruu_gfx_swap,
  (void*)ruu_gfx_tex_bind,
  (void*)ruu_gfx_tex_init,
  (void*)ruu_gfx_tex_set,
  (void*)ruu_gfx_tex_upload,
  (void*)ruu_gfx_tris_add,
  (void*)ruu_gfx_tris_add_uv,
  (void*)ruu_gfx_tris_clear,
  (void*)ruu_gfx_tris_count,
  (void*)ruu_gfx_tris_draw,
  (void*)ruu_gfx_vsync,
  (void*)ruu_gfx_width
};

int main(void) {
  size_t n = sizeof(symbols) / sizeof(symbols[0]);
  size_t i;
  for (i = 0; i < n; i++) if (!symbols[i]) { printf("host_shim_symbols null=%zu\n", i); return 1; }
  printf("host_shim_symbols linked=%zu\n", n);
  return 0;
}

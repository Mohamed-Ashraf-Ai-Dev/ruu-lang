// ---- Stage 4: batched triangles, gradient/texture shaders, FBO blur ----
// Tessellated Ruu paths are pushed as fixed-point (1/256 px) triangles and drawn
// in one glDrawArrays. Blending matches the CPU blend (src, 1-src alpha) to
// within the GL's rounding (+-1 LSB vs the integer (x+127)/255; not byte-exact).
//
// Device lessons (first phone run): fragment shaders are mediump on GLES2 by
// default and fp16 overflows at 65504, so ALL gradient math runs on normalized
// [0,1] coordinates (pixel-space dot products produced Inf/NaN -> flat colors).
// Textures use per-vertex UVs; screen-space sampling broke as soon as the
// surface was not 512 px wide.
#define RUU_GL_BLEND 0x0BE2
#define RUU_GL_SCISSOR_TEST 0x0C11
#define RUU_GL_SRC_ALPHA 0x0302
#define RUU_GL_ONE_MINUS_SRC_ALPHA 0x0303
#define RUU_GL_FRAMEBUFFER 0x8D40
#define RUU_GL_COLOR_ATTACHMENT0 0x8CE0
#define RUU_GL_FRAMEBUFFER_COMPLETE 0x8CD5
#define RUU_GL_LINEAR 0x2601
void glBlendFunc(unsigned int, unsigned int);
void glGenFramebuffers(int, unsigned int*);
void glBindFramebuffer(unsigned int, unsigned int);
void glFramebufferTexture2D(unsigned int, unsigned int, unsigned int, unsigned int, int);
unsigned int glCheckFramebufferStatus(unsigned int);
void glDeleteFramebuffers(int, const unsigned int*);
void glDeleteTextures(int, const unsigned int*);
void glCopyTexSubImage2D(unsigned int, int, int, int, int, int, int, int);
void glUniform1f(int, float);

static float* g_bt = 0;           // batched triangles: 4 floats per vertex (x, y, u, v)
static int64_t g_bt_n = 0, g_bt_cap = 0;  // g_bt_n in floats

void ruu_gfx_tris_clear(void) { g_bt_n = 0; }
int64_t ruu_gfx_tris_count(void) { return g_bt_n / 12; }
static void tris_grow(int64_t need) {
  if (g_bt_n + need > g_bt_cap) {
    int64_t nc = g_bt_cap ? g_bt_cap * 2 : 8192;
    while (nc < g_bt_n + need) nc *= 2;
    float* nb = (float*)realloc(g_bt, (size_t)nc * sizeof(float));
    if (!nb) return;
    g_bt = nb; g_bt_cap = nc;
  }
}
void ruu_gfx_tris_add(int64_t x1, int64_t y1, int64_t x2, int64_t y2, int64_t x3, int64_t y3) {
  tris_grow(12);
  if (!g_bt) return;
  float* p = g_bt + g_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = 0.0f; p[3] = 0.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = 0.0f; p[7] = 0.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = 0.0f; p[11] = 0.0f;
  g_bt_n += 12;
}
// UVs are fixed-point too: 256 = 1.0.
void ruu_gfx_tris_add_uv(int64_t x1, int64_t y1, int64_t u1, int64_t v1, int64_t x2, int64_t y2, int64_t u2, int64_t v2, int64_t x3, int64_t y3, int64_t u3, int64_t v3) {
  tris_grow(12);
  if (!g_bt) return;
  float* p = g_bt + g_bt_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)u1 / 256.0f; p[3] = (float)v1 / 256.0f;
  p[4] = (float)x2 / 256.0f; p[5] = (float)y2 / 256.0f; p[6] = (float)u2 / 256.0f; p[7] = (float)v2 / 256.0f;
  p[8] = (float)x3 / 256.0f; p[9] = (float)y3 / 256.0f; p[10] = (float)u3 / 256.0f; p[11] = (float)v3 / 256.0f;
  g_bt_n += 12;
}

// Fill style: 0 solid, 1 linear gradient, 2 radial gradient, 3 texture.
static int g_style = 0;
static float g_gp[4];             // pixel space: linear x0,y0,x1,y1; radial cx,cy,r,unused
static float g_gc0[4], g_gc1[4];
static unsigned int g_style_tex = 0;

static void unpack_rgba(int64_t v, float* out) {
  out[0] = (float)((v >> 24) & 255) / 255.0f;
  out[1] = (float)((v >> 16) & 255) / 255.0f;
  out[2] = (float)((v >> 8) & 255) / 255.0f;
  out[3] = (float)(v & 255) / 255.0f;
}
void ruu_gfx_fill_solid(void) { g_style = 0; }
void ruu_gfx_grad_linear(int64_t x0, int64_t y0, int64_t x1, int64_t y1, int64_t c0, int64_t c1) {
  g_style = 1;
  g_gp[0] = (float)x0 / 256.0f; g_gp[1] = (float)y0 / 256.0f;
  g_gp[2] = (float)x1 / 256.0f; g_gp[3] = (float)y1 / 256.0f;
  unpack_rgba(c0, g_gc0); unpack_rgba(c1, g_gc1);
}
void ruu_gfx_grad_radial(int64_t cx, int64_t cy, int64_t r, int64_t c0, int64_t c1) {
  g_style = 2;
  g_gp[0] = (float)cx / 256.0f; g_gp[1] = (float)cy / 256.0f;
  g_gp[2] = (float)r / 256.0f; g_gp[3] = 0.0f;
  unpack_rgba(c0, g_gc0); unpack_rgba(c1, g_gc1);
}

// Generic batch program: per-vertex pixel position + uv. All varying math in
// normalized [0,1] coordinates so mediump fragment shaders cannot overflow.
static unsigned int g_batch_prog = 0;
static int g_batch_bad = 0;
static int g_batch_loc_p = -1, g_batch_loc_uv = -1, g_batch_loc_res = -1, g_batch_loc_mode = -1,
           g_batch_loc_col = -1, g_batch_loc_gp = -1, g_batch_loc_c0 = -1, g_batch_loc_c1 = -1,
           g_batch_loc_tex = -1, g_batch_loc_aspect = -1;
static int batch_prog_up(void) {
  if (g_batch_prog) return 1;
  if (g_batch_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 p; attribute vec2 uv; uniform vec2 res; varying vec2 vnv; varying vec2 vuv;"
    "void main(){ vec2 c = (p / res) * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); vnv = p / res; vuv = uv; }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vnv; varying vec2 vuv; uniform int mode; uniform vec4 col; uniform vec4 gp; uniform vec4 gc0; uniform vec4 gc1; uniform sampler2D tex; uniform float aspect;"
    "void main(){"
    "  if (mode == 0) { gl_FragColor = col; }"
    "  else if (mode == 3) { gl_FragColor = texture2D(tex, vuv) * vec4(1.0, 1.0, 1.0, col.a); }"
    "  else if (mode == 4) { vec4 t4 = texture2D(tex, vuv); gl_FragColor = vec4(col.r, col.g, col.b, col.a * t4.a); }"
    "  else {"
    "    float t;"
    "    if (mode == 1) { vec2 d = gp.zw - gp.xy; float l2 = dot(d, d); t = l2 > 0.0 ? clamp(dot(vnv - gp.xy, d) / l2, 0.0, 1.0) : 0.0; }"
    "    else { vec2 dd = (vnv - gp.xy) * vec2(aspect, 1.0); t = gp.z > 0.0 ? clamp(length(dd) / gp.z, 0.0, 1.0) : 0.0; }"
    "    gl_FragColor = mix(gc0, gc1, t);"
    "  }"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_batch_bad = 1; return 0; }
  g_batch_prog = glCreateProgram();
  glAttachShader(g_batch_prog, vs);
  glAttachShader(g_batch_prog, fs);
  glLinkProgram(g_batch_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_batch_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "batch program link failed"); g_batch_prog = 0; g_batch_bad = 1; return 0; }
  g_batch_loc_p = glGetAttribLocation(g_batch_prog, "p");
  g_batch_loc_uv = glGetAttribLocation(g_batch_prog, "uv");
  g_batch_loc_res = glGetUniformLocation(g_batch_prog, "res");
  g_batch_loc_mode = glGetUniformLocation(g_batch_prog, "mode");
  g_batch_loc_col = glGetUniformLocation(g_batch_prog, "col");
  g_batch_loc_gp = glGetUniformLocation(g_batch_prog, "gp");
  g_batch_loc_c0 = glGetUniformLocation(g_batch_prog, "gc0");
  g_batch_loc_c1 = glGetUniformLocation(g_batch_prog, "gc1");
  g_batch_loc_tex = glGetUniformLocation(g_batch_prog, "tex");
  g_batch_loc_aspect = glGetUniformLocation(g_batch_prog, "aspect");
  if (g_batch_loc_p < 0 || g_batch_loc_res < 0 || g_batch_loc_mode < 0) { g_batch_bad = 1; return 0; }
  return 1;
}

// Draw the batch with the current fill style. color is 0xRRGGBBAA.
int64_t ruu_gfx_tris_draw(int64_t color) {
  if (!g_gfx_surf || g_bt_n < 12 || !batch_prog_up()) return 0;
  ruu_gfx_bind_draw();
  float col[4]; unpack_rgba(color, col);
  glUseProgram(g_batch_prog);
  glUniform2f(g_batch_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_batch_loc_mode, (g_style == 3 || g_style == 4) ? (g_style_tex ? g_style : 0) : g_style);
  glUniform4f(g_batch_loc_col, col[0], col[1], col[2], col[3]);
  // gradient geometry, normalized to [0,1] (aspect-corrected for radial)
  float aw = g_gfx_w > 0 ? (float)g_gfx_w : 1.0f, ah = g_gfx_h > 0 ? (float)g_gfx_h : 1.0f;
  glUniform4f(g_batch_loc_gp, g_gp[0] / aw, g_gp[1] / ah, g_gp[2] / aw, g_gp[3] / ah);
  glUniform4f(g_batch_loc_c0, g_gc0[0], g_gc0[1], g_gc0[2], g_gc0[3]);
  glUniform4f(g_batch_loc_c1, g_gc1[0], g_gc1[1], g_gc1[2], g_gc1[3]);
  glUniform1f(g_batch_loc_aspect, aw / ah);
  if ((g_style == 3 || g_style == 4) && g_style_tex) {
    glBindTexture(RUU_GL_TEXTURE_2D, g_style_tex);
    glUniform1i(g_batch_loc_tex, 0);
  }
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glEnableVertexAttribArray((unsigned int)g_batch_loc_p);
  glVertexAttribPointer((unsigned int)g_batch_loc_p, 2, RUU_GL_FLOAT, 0, 16, g_bt);
  if (g_batch_loc_uv >= 0) {
    glEnableVertexAttribArray((unsigned int)g_batch_loc_uv);
    glVertexAttribPointer((unsigned int)g_batch_loc_uv, 2, RUU_GL_FLOAT, 0, 16, g_bt + 2);
  }
  glDrawArrays(RUU_GL_TRIANGLES, 0, (int)g_bt_n / 4);
  glDisableVertexAttribArray((unsigned int)g_batch_loc_p);
  if (g_batch_loc_uv >= 0) glDisableVertexAttribArray((unsigned int)g_batch_loc_uv);
  glDisable(RUU_GL_BLEND);
  if (g_style == 3 || g_style == 4) glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// Texture staging: a second software buffer the Ruu side paints pixel by pixel,
// uploaded on demand. NEAREST + CLAMP, matching the blit path's exact-pixels rule.
static unsigned char* g_tx = 0;
static int64_t g_tx_w = 0, g_tx_h = 0;
int64_t ruu_gfx_tex_init(int64_t w, int64_t h) {
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) return 0;
  free(g_tx);
  g_tx = (unsigned char*)malloc((size_t)w * (size_t)h * 4);
  if (!g_tx) { g_tx_w = 0; g_tx_h = 0; return 0; }
  memset(g_tx, 0, (size_t)w * (size_t)h * 4);
  g_tx_w = w; g_tx_h = h;
  return 1;
}
void ruu_gfx_style_tint(void) { g_style = 4; }
void ruu_gfx_tex_set(int64_t x, int64_t y, int64_t v) {
  if (!g_tx || x < 0 || y < 0 || x >= g_tx_w || y >= g_tx_h) return;
  unsigned char* p = g_tx + ((size_t)y * (size_t)g_tx_w + (size_t)x) * 4;
  p[0] = (unsigned char)((v >> 24) & 255); p[1] = (unsigned char)((v >> 16) & 255);
  p[2] = (unsigned char)((v >> 8) & 255); p[3] = (unsigned char)(v & 255);
}
int64_t ruu_gfx_tex_upload(void) {
  if (!g_tx || g_tx_w <= 0) return 0;
  if (!g_style_tex) glGenTextures(1, &g_style_tex);
  if (!g_style_tex) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, g_style_tex);
  glPixelStorei(RUU_GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_tx_w, (int)g_tx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, g_tx);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  g_style = 3;
  return (int64_t)g_style_tex;
}

// ---- Named image textures (comp::Img handles): stage pixels into g_tx,
// commit to a FRESH texture id, draw axis-aligned. The draw shader reproduces
// the CPU blit's corner-aligned bilinear mapping (comp::blit_img_scaled:
// dst corner px maps to src corner texel) with 4 NEAREST fetches, so the GPU
// image matches the CPU reference texel-for-texel (up to blend rounding).
int64_t ruu_gfx_img_begin(int64_t w, int64_t h) { return ruu_gfx_tex_init(w, h); }
void ruu_gfx_img_set(int64_t x, int64_t y, int64_t v) { ruu_gfx_tex_set(x, y, v); }
int64_t ruu_gfx_img_commit(void) {
  if (!g_tx || g_tx_w <= 0) return 0;
  unsigned int t = 0;
  glGenTextures(1, &t);
  if (!t) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, t);
  glPixelStorei(RUU_GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_tx_w, (int)g_tx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, g_tx);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return (int64_t)t;
}
void ruu_gfx_img_free(int64_t id) { unsigned int t = (unsigned int)id; if (t) glDeleteTextures(1, &t); }

static unsigned int g_img_prog = 0;
static int g_img_bad = 0;
static int g_img_loc_c = -1, g_img_loc_res = -1, g_img_loc_rect = -1, g_img_loc_imgwh = -1, g_img_loc_dstwh = -1, g_img_loc_tex = -1;
// Compile+link helper for the one-off programs (the img blit below). Same
// shape as the batch/blur blocks: tri_shader compiles each stage (the tag is
// for its error log), this links and reports. Missing in run-7: the Android
// cross-compile (clang, C99) rejects the implicit declaration.
static unsigned int prog_up(const char* vsrc, const char* vtag, const char* fsrc, const char* ftag) {
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER, vsrc, vtag);
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER, fsrc, ftag) : 0;
  if (!vs || !fs) { return 0; }
  unsigned int p = glCreateProgram();
  glAttachShader(p, vs);
  glAttachShader(p, fs);
  glLinkProgram(p);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(p, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "img program link failed"); return 0; }
  return p;
}
static int img_prog_up(void) {
  if (g_img_bad) return 0;
  if (g_img_prog) return 1;
  g_img_prog = prog_up(
    "attribute vec2 c; uniform vec2 res; uniform vec4 rect; varying vec2 vrel;"
    "void main(){ vec2 px = rect.xy + c * rect.zw; gl_Position = vec4(px.x / res.x * 2.0 - 1.0, 1.0 - px.y / res.y * 2.0, 0.0, 1.0); vrel = c * rect.zw; }", "vertex",
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vrel; uniform sampler2D tex; uniform vec2 imgwh; uniform vec2 dstwh;"
    "void main(){"
    // Pixel-center relative coord, then the CPU's corner-aligned mapping:
    // dst pixel i samples src at i * (imgwh - 1) / (dstwh - 1).
    "  vec2 rel = vrel - 0.5;"
    "  vec2 denom = max(dstwh - vec2(1.0, 1.0), vec2(1.0, 1.0));"
    "  vec2 f = rel * (imgwh - vec2(1.0, 1.0)) / denom;"
    "  f = clamp(f, vec2(0.0, 0.0), imgwh - vec2(1.0, 1.0));"
    "  vec2 i0 = floor(f);"
    "  vec2 fr = f - i0;"
    "  vec2 i1 = min(i0 + vec2(1.0, 1.0), imgwh - vec2(1.0, 1.0));"
    "  vec4 c00 = texture2D(tex, (i0 + 0.5) / imgwh);"
    "  vec4 c10 = texture2D(tex, vec2((i1.x + 0.5) / imgwh.x, (i0.y + 0.5) / imgwh.y));"
    "  vec4 c01 = texture2D(tex, vec2((i0.x + 0.5) / imgwh.x, (i1.y + 0.5) / imgwh.y));"
    "  vec4 c11 = texture2D(tex, (i1 + 0.5) / imgwh);"
    "  gl_FragColor = mix(mix(c00, c10, fr.x), mix(c01, c11, fr.x), fr.y);"
    "}", "fragment");
  if (!g_img_prog) { g_img_bad = 1; return 0; }
  g_img_loc_c = glGetAttribLocation(g_img_prog, "c");
  g_img_loc_res = glGetUniformLocation(g_img_prog, "res");
  g_img_loc_rect = glGetUniformLocation(g_img_prog, "rect");
  g_img_loc_imgwh = glGetUniformLocation(g_img_prog, "imgwh");
  g_img_loc_dstwh = glGetUniformLocation(g_img_prog, "dstwh");
  g_img_loc_tex = glGetUniformLocation(g_img_prog, "tex");
  if (g_img_loc_c < 0 || g_img_loc_res < 0 || g_img_loc_rect < 0 || g_img_loc_imgwh < 0 || g_img_loc_dstwh < 0 || g_img_loc_tex < 0) { g_img_bad = 1; return 0; }
  return 1;
}
int64_t ruu_gfx_img_draw(int64_t id, int64_t iw, int64_t ih, int64_t dx, int64_t dy, int64_t dw, int64_t dh) {
  if (!g_gfx_surf || id <= 0 || iw <= 0 || ih <= 0 || dw <= 0 || dh <= 0) return 0;
  if (!img_prog_up()) return 0;
  ruu_gfx_bind_draw();
  glUseProgram(g_img_prog);
  glUniform2f(g_img_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_img_loc_rect, (float)dx, (float)dy, (float)dw, (float)dh);
  glUniform2f(g_img_loc_imgwh, (float)iw, (float)ih);
  glUniform2f(g_img_loc_dstwh, (float)dw, (float)dh);
  glUniform1i(g_img_loc_tex, 0);
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glBindTexture(RUU_GL_TEXTURE_2D, (unsigned int)id);
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_img_loc_c);
  glVertexAttribPointer((unsigned int)g_img_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_img_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// FBO-backed separable blur of an on-screen region: copy the region into FBO A,
// blur A->B horizontal, B->A vertical, draw A back where it came from. Fixed
// 5-tap gaussian; radius scales the tap spread. Returns 1 on success.
static unsigned int g_fbo[2] = { 0, 0 };
static unsigned int g_fbo_tex[2] = { 0, 0 };
static int64_t g_fbo_w = 0, g_fbo_h = 0;
static unsigned int g_blur_prog = 0;
static int g_blur_bad = 0;
static int g_blur_loc_c = -1, g_blur_loc_texel = -1, g_blur_loc_tex = -1, g_blur_loc_dir = -1, g_blur_loc_spread = -1;
static int blur_prog_up(void) {
  if (g_blur_prog) return 1;
  if (g_blur_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 c; varying vec2 t; void main(){ gl_Position = vec4(c.x * 2.0 - 1.0, c.y * 2.0 - 1.0, 0.0, 1.0); t = c; }", "vertex");
  // 9-tap gaussian: spacing = radius/4, sigma = radius/3. The weights are
  // radius-independent (i*spacing/sigma = i*0.75), so they are literals here.
  // The old 5-tap kernel spaced taps at 1.38/3.23 * radius/3, which at device
  // radii (>20px) undersampled the curve and ghosted hard silhouettes.
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 t; uniform sampler2D tex; uniform vec2 texel; uniform vec2 dir; uniform float spread;"
    "void main(){"
    "  vec2 s = dir * texel * spread;"
    "  vec4 acc = texture2D(tex, t) * 0.2993720;"
    "  acc += (texture2D(tex, t + s) + texture2D(tex, t - s)) * 0.2259780;"
    "  acc += (texture2D(tex, t + s * 2.0) + texture2D(tex, t - s * 2.0)) * 0.0971920;"
    "  acc += (texture2D(tex, t + s * 3.0) + texture2D(tex, t - s * 3.0)) * 0.0238180;"
    "  acc += (texture2D(tex, t + s * 4.0) + texture2D(tex, t - s * 4.0)) * 0.0033260;"
    "  gl_FragColor = acc;"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_blur_bad = 1; return 0; }
  g_blur_prog = glCreateProgram();
  glAttachShader(g_blur_prog, vs);
  glAttachShader(g_blur_prog, fs);
  glLinkProgram(g_blur_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_blur_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "blur program link failed"); g_blur_prog = 0; g_blur_bad = 1; return 0; }
  g_blur_loc_c = glGetAttribLocation(g_blur_prog, "c");
  g_blur_loc_tex = glGetUniformLocation(g_blur_prog, "tex");
  g_blur_loc_texel = glGetUniformLocation(g_blur_prog, "texel");
  g_blur_loc_dir = glGetUniformLocation(g_blur_prog, "dir");
  g_blur_loc_spread = glGetUniformLocation(g_blur_prog, "spread");
  if (g_blur_loc_c < 0 || g_blur_loc_tex < 0 || g_blur_loc_texel < 0 || g_blur_loc_dir < 0 || g_blur_loc_spread < 0) { g_blur_bad = 1; return 0; }
  return 1;
}
static int fbo_up(int64_t w, int64_t h) {
  if (g_fbo[0] && g_fbo_w == w && g_fbo_h == h) return 1;
  if (g_fbo[0]) { glDeleteFramebuffers(2, g_fbo); glDeleteTextures(2, g_fbo_tex); g_fbo[0] = 0; g_fbo[1] = 0; g_fbo_tex[0] = 0; g_fbo_tex[1] = 0; }
  glGenTextures(2, g_fbo_tex);
  glGenFramebuffers(2, g_fbo);
  if (!g_fbo[0] || !g_fbo[1] || !g_fbo_tex[0] || !g_fbo_tex[1]) return 0;
  for (int i = 0; i < 2; i++) {
    glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[i]);
    glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)w, (int)h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, 0);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_LINEAR);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_LINEAR);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
    glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
    glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_fbo[i]);
    glFramebufferTexture2D(RUU_GL_FRAMEBUFFER, RUU_GL_COLOR_ATTACHMENT0, RUU_GL_TEXTURE_2D, g_fbo_tex[i], 0);
    if (glCheckFramebufferStatus(RUU_GL_FRAMEBUFFER) != RUU_GL_FRAMEBUFFER_COMPLETE) { glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0); return 0; }
  }
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  g_fbo_w = w; g_fbo_h = h;
  return 1;
}
// forward decls: the flip-copy program is defined below (it reuses tri_shader)
static unsigned int g_copy_prog;
static int g_copy_loc_c, g_copy_loc_res, g_copy_loc_rect, g_copy_loc_tex;
static int copy_prog_up(void);
int64_t ruu_gfx_blur(int64_t x, int64_t y, int64_t w, int64_t h, int64_t radius) {
  if (!g_gfx_surf || w <= 0 || h <= 0 || radius <= 0) return 0;
  // Clamp to the surface (same as the host shim): glCopyTexSubImage2D pixels
  // outside the framebuffer are undefined. Callers should keep blur regions
  // in-canvas; the CPU reference reads 0 beyond the canvas instead of this
  // edge clamp, so edge-crossing regions are approximate by design.
  if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
  if (x + w > g_gfx_w) w = g_gfx_w - x; if (y + h > g_gfx_h) h = g_gfx_h - y;
  if (w <= 0 || h <= 0) return 0;
  if (!blur_prog_up() || !fbo_up(w, h)) return 0;
  ruu_gfx_bind_draw(); // the copy below reads from the draw target (default FB, or the resolve FBO)
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  // region -> fbo A (read from the draw framebuffer while it is still bound)
  glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[0]);
  glCopyTexSubImage2D(RUU_GL_TEXTURE_2D, 0, 0, 0, (int)x, (int)(g_gfx_h - y - h), (int)w, (int)h);
  glUseProgram(g_blur_prog);
  glUniform2f(g_blur_loc_texel, 1.0f / (float)w, 1.0f / (float)h);
  glUniform1f(g_blur_loc_spread, (float)radius / 4.0f);
  glUniform1i(g_blur_loc_tex, 0);
  glEnableVertexAttribArray((unsigned int)g_blur_loc_c);
  glVertexAttribPointer((unsigned int)g_blur_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glViewport(0, 0, (int)w, (int)h);
  glDisable(RUU_GL_SCISSOR_TEST); // offscreen passes are region-sized; the
  // copy-back's bind_draw re-applies the surface clip
  for (int pass = 0; pass < 2; pass++) {
    int src = pass, dst = 1 - pass;
    glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_fbo[dst]);
    glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[src]);
    if (pass == 0) { glUniform2f(g_blur_loc_dir, 1.0f, 0.0f); } else { glUniform2f(g_blur_loc_dir, 0.0f, 1.0f); }
    glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  }
  glDisableVertexAttribArray((unsigned int)g_blur_loc_c);
  ruu_gfx_bind_draw(); // copy-back lands in the draw target (default FB, or the resolve FBO)
  glViewport(0, 0, (int)g_gfx_w, (int)g_gfx_h);
  // draw fbo A back over the region, 1:1, through the flip-copy program (the
  // FBO texture is bottom-up relative to the screen region)
  if (!copy_prog_up()) return 0;
  glUseProgram(g_copy_prog);
  glUniform2f(g_copy_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_copy_loc_rect, (float)x, (float)y, (float)w, (float)h);
  glUniform1i(g_copy_loc_tex, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, g_fbo_tex[0]);
  float quad2[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_copy_loc_c);
  glVertexAttribPointer((unsigned int)g_copy_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad2);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_copy_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  return 1;
}

// 1:1 texture copy into a screen rect, flipping vertically (FBO textures are
// bottom-up; the fb blit texture is top-down, so the blit program cannot be
// reused for FBO results).
static unsigned int g_copy_prog = 0;
static int g_copy_bad = 0;
static int g_copy_loc_c = -1, g_copy_loc_res = -1, g_copy_loc_rect = -1, g_copy_loc_tex = -1;
static int copy_prog_up(void) {
  if (g_copy_prog) return 1;
  if (g_copy_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 c; uniform vec2 res; uniform vec4 rect; varying vec2 t; void main(){ vec2 px = rect.xy + c * rect.zw; gl_Position = vec4(px.x / res.x * 2.0 - 1.0, 1.0 - px.y / res.y * 2.0, 0.0, 1.0); t = vec2(c.x, 1.0 - c.y); }", "vertex");
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "precision mediump float; varying vec2 t; uniform sampler2D tex; void main(){ gl_FragColor = texture2D(tex, t); }", "fragment") : 0;
  if (!vs || !fs) { g_copy_bad = 1; return 0; }
  g_copy_prog = glCreateProgram();
  glAttachShader(g_copy_prog, vs);
  glAttachShader(g_copy_prog, fs);
  glLinkProgram(g_copy_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_copy_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "copy program link failed"); g_copy_prog = 0; g_copy_bad = 1; return 0; }
  g_copy_loc_c = glGetAttribLocation(g_copy_prog, "c");
  g_copy_loc_res = glGetUniformLocation(g_copy_prog, "res");
  g_copy_loc_rect = glGetUniformLocation(g_copy_prog, "rect");
  g_copy_loc_tex = glGetUniformLocation(g_copy_prog, "tex");
  if (g_copy_loc_c < 0 || g_copy_loc_res < 0 || g_copy_loc_rect < 0 || g_copy_loc_tex < 0) { g_copy_bad = 1; return 0; }
  return 1;
}

// ---- Resolve FBO (opt-in via ruu_gfx_set_resolve): render the whole scene
// into a single-sampled offscreen texture and present it to the window surface
// at swap. WHY: GLES2 leaves glReadPixels/glCopyTexSubImage2D from a
// MULTISAMPLED default framebuffer implementation-defined - on the Android 16
// test phone glReadPixels from the msaa=1 surface returns all zeros with no GL
// error (and reads after eglSwapBuffers are undefined anyway). With resolve on,
// every draw lands in g_rfbo, readbacks hit g_rfbo (spec-defined, single
// sample, survives swap), and swap draws the texture fullscreen.
// Tradeoff: the scene no longer gets MSAA smoothing (the FBO has one sample),
// so this is the correctness fallback for proof/metrics runs, not the AA path.
static int g_want_resolve = 0;
static unsigned int g_rfbo = 0, g_rfbo_tex = 0;
static int64_t g_rfbo_w = 0, g_rfbo_h = 0;
void ruu_gfx_set_resolve(int64_t v) { g_want_resolve = v ? 1 : 0; }
int64_t ruu_gfx_resolve(void) { return (int64_t)g_want_resolve; }
static int rfbo_up(void) {
  if (!g_want_resolve || !g_gfx_surf || g_gfx_w <= 0 || g_gfx_h <= 0) return 0;
  if (g_rfbo && g_rfbo_w == g_gfx_w && g_rfbo_h == g_gfx_h) return 1;
  if (g_rfbo) { glDeleteFramebuffers(1, &g_rfbo); glDeleteTextures(1, &g_rfbo_tex); g_rfbo = 0; g_rfbo_tex = 0; }
  glGenTextures(1, &g_rfbo_tex);
  glGenFramebuffers(1, &g_rfbo);
  if (!g_rfbo || !g_rfbo_tex) return 0;
  glBindTexture(RUU_GL_TEXTURE_2D, g_rfbo_tex);
  glTexImage2D(RUU_GL_TEXTURE_2D, 0, (int)RUU_GL_RGBA, (int)g_gfx_w, (int)g_gfx_h, 0, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, 0);
  // NEAREST: swap presents 1:1, no filtering
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MIN_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_MAG_FILTER, RUU_GL_NEAREST);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_S, RUU_GL_CLAMP_TO_EDGE);
  glTexParameteri(RUU_GL_TEXTURE_2D, RUU_GL_TEXTURE_WRAP_T, RUU_GL_CLAMP_TO_EDGE);
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, g_rfbo);
  glFramebufferTexture2D(RUU_GL_FRAMEBUFFER, RUU_GL_COLOR_ATTACHMENT0, RUU_GL_TEXTURE_2D, g_rfbo_tex, 0);
  int okc = glCheckFramebufferStatus(RUU_GL_FRAMEBUFFER) == RUU_GL_FRAMEBUFFER_COMPLETE;
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
  if (!okc) { glDeleteFramebuffers(1, &g_rfbo); glDeleteTextures(1, &g_rfbo_tex); g_rfbo = 0; g_rfbo_tex = 0; return 0; }
  g_rfbo_w = g_gfx_w; g_rfbo_h = g_gfx_h;
  return 1;
}
// Every draw/read entry point calls this first: with resolve off it binds the
// default framebuffer (same as before), with resolve on it binds the FBO.
// Clip rectangle (mirrors gfx::set_clip on the CPU canvas): every draw op is
// cut to it, reads and the present path are not. Applied wherever the
// full-size draw target is bound; the blur's region-sized FBO passes disable
// the test and the copy-back's bind_draw re-applies it.
static int g_clip_on = 0;
static int64_t g_cx = 0, g_cy = 0, g_cw = 0, g_ch = 0;
static void clip_apply(void) {
  if (!g_clip_on) { glDisable(RUU_GL_SCISSOR_TEST); return; }
  glEnable(RUU_GL_SCISSOR_TEST);
  glScissor((int)g_cx, (int)(g_gfx_h - g_cy - g_ch), (int)g_cw, (int)g_ch);
}
void ruu_gfx_set_clip(int64_t x, int64_t y, int64_t w, int64_t h) {
  if (x < 0) { w += x; x = 0; }
  if (y < 0) { h += y; y = 0; }
  if (x + w > g_gfx_w) { w = g_gfx_w - x; }
  if (y + h > g_gfx_h) { h = g_gfx_h - y; }
  if (w < 0) { w = 0; }
  if (h < 0) { h = 0; }
  g_cx = x; g_cy = y; g_cw = w; g_ch = h; g_clip_on = 1; clip_apply();
}
void ruu_gfx_clear_clip(void) { g_clip_on = 0; glDisable(RUU_GL_SCISSOR_TEST); }
void ruu_gfx_bind_draw(void) { glBindFramebuffer(RUU_GL_FRAMEBUFFER, rfbo_up() ? g_rfbo : 0); clip_apply(); }
// Present the resolve texture to the window surface (called from ruu_gfx_swap).
void ruu_gfx_resolve_present(void) {
  if (!rfbo_up() || !copy_prog_up()) return;
  glBindFramebuffer(RUU_GL_FRAMEBUFFER, 0);
  glViewport(0, 0, (int)g_gfx_w, (int)g_gfx_h);
  glUseProgram(g_copy_prog);
  glUniform2f(g_copy_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform4f(g_copy_loc_rect, 0.0f, 0.0f, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_copy_loc_tex, 0);
  glBindTexture(RUU_GL_TEXTURE_2D, g_rfbo_tex);
  float quad[12] = { 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1 };
  glEnableVertexAttribArray((unsigned int)g_copy_loc_c);
  glVertexAttribPointer((unsigned int)g_copy_loc_c, 2, RUU_GL_FLOAT, 0, 0, quad);
  glDrawArrays(RUU_GL_TRIANGLES, 0, 6);
  glDisableVertexAttribArray((unsigned int)g_copy_loc_c);
  glBindTexture(RUU_GL_TEXTURE_2D, 0);
}

// One pixel of the surface, 0xRRGGBBAA (for GPU-vs-CPU diff scans from Ruu).
int64_t ruu_gfx_read_px(int64_t x, int64_t y) {
  if (!g_gfx_surf || x < 0 || y < 0 || x >= g_gfx_w || y >= g_gfx_h) return 0;
  ruu_gfx_bind_draw();
  unsigned char p[4] = { 0, 0, 0, 0 };
  glReadPixels((int)x, (int)(g_gfx_h - 1 - y), 1, 1, RUU_GL_RGBA, RUU_GL_UNSIGNED_BYTE, p);
  return ((int64_t)p[0] << 24) | ((int64_t)p[1] << 16) | ((int64_t)p[2] << 8) | (int64_t)p[3];
}

// ---- Fringe AA (opt-in, emitted by tess::tessellate_fringe): fringe strips
// carry a per-vertex coverage dc (fixed-point 1/256, 256 = covered) that
// multiplies the fill alpha. The fill fan comes from the half-pixel-eroded
// contour, so fan and strip share only the boundary line and translucent
// fills do not double-blend. The coverage ramp matches the CPU analytic
// fill's straight-edge coverage, keeping GPU output pixel-comparable.
static float* g_fg = 0;           // fringe triangles: 9 floats per vertex (x, y, sd1, n1x, n1y, sd2, n2x, n2y, conj)
static int64_t g_fg_n = 0, g_fg_cap = 0;
void ruu_gfx_fringe_clear(void) { g_fg_n = 0; }
int64_t ruu_gfx_fringe_count(void) { return g_fg_n / 27; }
static void fringe_grow(int64_t need) {
  if (g_fg_n + need > g_fg_cap) {
    int64_t nc = g_fg_cap ? g_fg_cap * 2 : 8192;
    while (nc < g_fg_n + need) nc *= 2;
    float* nb = (float*)realloc(g_fg, (size_t)nc * sizeof(float));
    if (!nb) return;
    g_fg = nb; g_fg_cap = nc;
  }
}
void ruu_gfx_fringe_add(int64_t x1, int64_t y1, int64_t s1, int64_t a1, int64_t b1, int64_t t1, int64_t u1, int64_t v1, int64_t w1,
                        int64_t x2, int64_t y2, int64_t s2, int64_t a2, int64_t b2, int64_t t2, int64_t u2, int64_t v2, int64_t w2,
                        int64_t x3, int64_t y3, int64_t s3, int64_t a3, int64_t b3, int64_t t3, int64_t u3, int64_t v3, int64_t w3) {
  fringe_grow(27);
  if (!g_fg) return;
  float* p = g_fg + g_fg_n;
  p[0] = (float)x1 / 256.0f; p[1] = (float)y1 / 256.0f; p[2] = (float)s1 / 256.0f; p[3] = (float)a1 / 256.0f; p[4] = (float)b1 / 256.0f; p[5] = (float)t1 / 256.0f; p[6] = (float)u1 / 256.0f; p[7] = (float)v1 / 256.0f; p[8] = (float)w1 / 256.0f;
  p[9] = (float)x2 / 256.0f; p[10] = (float)y2 / 256.0f; p[11] = (float)s2 / 256.0f; p[12] = (float)a2 / 256.0f; p[13] = (float)b2 / 256.0f; p[14] = (float)t2 / 256.0f; p[15] = (float)u2 / 256.0f; p[16] = (float)v2 / 256.0f; p[17] = (float)w2 / 256.0f;
  p[18] = (float)x3 / 256.0f; p[19] = (float)y3 / 256.0f; p[20] = (float)s3 / 256.0f; p[21] = (float)a3 / 256.0f; p[22] = (float)b3 / 256.0f; p[23] = (float)t3 / 256.0f; p[24] = (float)u3 / 256.0f; p[25] = (float)v3 / 256.0f; p[26] = (float)w3 / 256.0f;
  g_fg_n += 27;
}

static unsigned int g_fr_prog = 0;
static int g_fr_bad = 0;
static int g_fr_loc_p = -1, g_fr_loc_d = -1, g_fr_loc_n = -1, g_fr_loc_d2 = -1, g_fr_loc_n2 = -1, g_fr_loc_c = -1, g_fr_loc_res = -1, g_fr_loc_mode = -1,
           g_fr_loc_col = -1, g_fr_loc_gp = -1, g_fr_loc_c0 = -1, g_fr_loc_c1 = -1,
           g_fr_loc_aspect = -1;
static int fringe_prog_up(void) {
  if (g_fr_prog) return 1;
  if (g_fr_bad) return 0;
  unsigned int vs = tri_shader(RUU_GL_VERTEX_SHADER,
    "attribute vec2 p; attribute float sd; attribute vec2 nrm; attribute float sd2; attribute vec2 nrm2; attribute float cnj; uniform vec2 res; varying vec2 vnv; varying float vsd; varying vec2 vn; varying float vsd2; varying vec2 vn2; varying float vcnj;"
    "void main(){ vec2 c = (p / res) * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); vnv = p / res; vsd = sd; vn = nrm; vsd2 = sd2; vn2 = nrm2; vcnj = cnj; }", "vertex");
  // Same fills as the batch shader (solid / linear / radial; no texture mode)
  // times the fringe coverage. All varying math normalized [0,1], mediump-safe.
  unsigned int fs = vs ? tri_shader(RUU_GL_FRAGMENT_SHADER,
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
    "varying vec2 vnv; varying float vsd; varying vec2 vn; varying float vsd2; varying vec2 vn2; varying float vcnj; uniform int mode; uniform vec4 col; uniform vec4 gp; uniform vec4 gc0; uniform vec4 gc1; uniform float aspect;"
    "void main(){"
    "  vec4 fill;"
    "  if (mode == 0) { fill = col; }"
    "  else {"
    "    float t;"
    "    if (mode == 1) { vec2 d = gp.zw - gp.xy; float l2 = dot(d, d); t = l2 > 0.0 ? clamp(dot(vnv - gp.xy, d) / l2, 0.0, 1.0) : 0.0; }"
    "    else { vec2 dd = (vnv - gp.xy) * vec2(aspect, 1.0); t = gp.z > 0.0 ? clamp(length(dd) / gp.z, 0.0, 1.0) : 0.0; }"
    "    fill = mix(gc0, gc1, t);"
    "  }"
    // Coverage: the same 4x4 subpixel-center tap count the CPU filler uses
    // (paths::fill, SUB=4): a tap is covered when its center is inside the
    // true edge, i.e. signed distance vsd + offset.n < 0.
    "  float cov = 0.0;"
    "  for (int i = 0; i < 4; i++) { for (int j = 0; j < 4; j++) {"
    "    vec2 o = vec2(-0.375 + 0.25 * float(i), -0.375 + 0.25 * float(j));"
    "    bool i1 = vsd + dot(o, vn) < 0.001;"
    "    bool i2 = vsd2 + dot(o, vn2) < 0.001;"
    // Convex corners: fill is the intersection of the two half-planes
    // (vcnj >= 0, AND). Reflex: the union (OR).
    "    if (vcnj >= 0.0 ? (i1 && i2) : (i1 || i2)) { cov += 1.0; }"
    "  } }"
    "  cov *= 0.0625;"
    "  if (cov <= 0.0) { discard; }"
    "  gl_FragColor = vec4(fill.rgb, fill.a * cov);"
    "}", "fragment") : 0;
  if (!vs || !fs) { g_fr_bad = 1; return 0; }
  g_fr_prog = glCreateProgram();
  glAttachShader(g_fr_prog, vs);
  glAttachShader(g_fr_prog, fs);
  glLinkProgram(g_fr_prog);
  glDeleteShader(vs);
  glDeleteShader(fs);
  int ok = 0;
  glGetProgramiv(g_fr_prog, RUU_GL_LINK_STATUS, &ok);
  if (!ok) { __android_log_write(6, "ruu", "fringe program link failed"); g_fr_prog = 0; g_fr_bad = 1; return 0; }
  g_fr_loc_p = glGetAttribLocation(g_fr_prog, "p");
  g_fr_loc_d = glGetAttribLocation(g_fr_prog, "sd");
  g_fr_loc_n = glGetAttribLocation(g_fr_prog, "nrm");
  g_fr_loc_d2 = glGetAttribLocation(g_fr_prog, "sd2");
  g_fr_loc_n2 = glGetAttribLocation(g_fr_prog, "nrm2");
  g_fr_loc_c = glGetAttribLocation(g_fr_prog, "cnj");
  g_fr_loc_res = glGetUniformLocation(g_fr_prog, "res");
  g_fr_loc_mode = glGetUniformLocation(g_fr_prog, "mode");
  g_fr_loc_col = glGetUniformLocation(g_fr_prog, "col");
  g_fr_loc_gp = glGetUniformLocation(g_fr_prog, "gp");
  g_fr_loc_c0 = glGetUniformLocation(g_fr_prog, "c0");
  g_fr_loc_c1 = glGetUniformLocation(g_fr_prog, "c1");
  g_fr_loc_aspect = glGetUniformLocation(g_fr_prog, "aspect");
  if (g_fr_loc_p < 0 || g_fr_loc_d < 0 || g_fr_loc_n < 0 || g_fr_loc_d2 < 0 || g_fr_loc_n2 < 0 || g_fr_loc_c < 0 || g_fr_loc_res < 0 || g_fr_loc_mode < 0) { g_fr_bad = 1; return 0; }
  return 1;
}

// Draw the fringe batch with the current fill style. color is 0xRRGGBBAA.
int64_t ruu_gfx_fringe_draw(int64_t color) {
  if (!g_gfx_surf || g_fg_n < 27 || !fringe_prog_up()) return 0;
  ruu_gfx_bind_draw();
  float col[4]; unpack_rgba(color, col);
  glUseProgram(g_fr_prog);
  glUniform2f(g_fr_loc_res, (float)g_gfx_w, (float)g_gfx_h);
  glUniform1i(g_fr_loc_mode, g_style == 3 ? 0 : g_style); // texture style: fringe as solid
  glUniform4f(g_fr_loc_col, col[0], col[1], col[2], col[3]);
  float aw = g_gfx_w > 0 ? (float)g_gfx_w : 1.0f, ah = g_gfx_h > 0 ? (float)g_gfx_h : 1.0f;
  glUniform4f(g_fr_loc_gp, g_gp[0] / aw, g_gp[1] / ah, g_gp[2] / aw, g_gp[3] / ah);
  glUniform4f(g_fr_loc_c0, g_gc0[0], g_gc0[1], g_gc0[2], g_gc0[3]);
  glUniform4f(g_fr_loc_c1, g_gc1[0], g_gc1[1], g_gc1[2], g_gc1[3]);
  glUniform1f(g_fr_loc_aspect, aw / ah);
  glEnable(RUU_GL_BLEND);
  glBlendFunc(RUU_GL_SRC_ALPHA, RUU_GL_ONE_MINUS_SRC_ALPHA);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_p);
  glVertexAttribPointer((unsigned int)g_fr_loc_p, 2, RUU_GL_FLOAT, 0, 36, g_fg);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_d);
  glVertexAttribPointer((unsigned int)g_fr_loc_d, 1, RUU_GL_FLOAT, 0, 36, g_fg + 2);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_n);
  glVertexAttribPointer((unsigned int)g_fr_loc_n, 2, RUU_GL_FLOAT, 0, 36, g_fg + 3);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_d2);
  glVertexAttribPointer((unsigned int)g_fr_loc_d2, 1, RUU_GL_FLOAT, 0, 36, g_fg + 5);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_n2);
  glVertexAttribPointer((unsigned int)g_fr_loc_n2, 2, RUU_GL_FLOAT, 0, 36, g_fg + 6);
  glEnableVertexAttribArray((unsigned int)g_fr_loc_c);
  glVertexAttribPointer((unsigned int)g_fr_loc_c, 1, RUU_GL_FLOAT, 0, 36, g_fg + 8);
  glDrawArrays(RUU_GL_TRIANGLES, 0, (int)g_fg_n / 9);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_p);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_d);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_n);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_d2);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_n2);
  glDisableVertexAttribArray((unsigned int)g_fr_loc_c);
  glDisable(RUU_GL_BLEND);
  return 1;
}

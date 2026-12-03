// ruu_text_glue: a small C ABI over vendored FreeType + HarfBuzz + SheenBidi, so the Ruu
// runtime (llvm.js RUU_RT_C / builtin table) can shape and rasterize text without carrying
// the libraries' headers. All positions are 26.6 fixed point unless the name says _px.
// Handles index static tables; 0 is always the invalid handle.
#include <stdlib.h>
#include <string.h>
#include <ft2build.h>
#include FT_FREETYPE_H
#include <hb.h>
#include <hb-ft.h>
#include <SheenBidi.h>

#define RT_MAX_FONTS 32
#define RT_MAX_RUNS 64
#define RT_MAX_BMS 256

typedef struct {
  hb_glyph_info_t* info;
  hb_glyph_position_t* pos;
  unsigned n;
  int rtl;            // paragraph base direction
  long width;         // sum of x advances, 26.6
  int font;           // owning font handle (for rasterizing)
} rt_run;

typedef struct {
  unsigned char* px;  // A8 coverage
  int w, h, left, top;
} rt_bm;

static FT_Library g_lib = NULL;
static FT_Face g_faces[RT_MAX_FONTS];
static unsigned char* g_face_data[RT_MAX_FONTS];
static rt_run g_runs[RT_MAX_RUNS];
static rt_bm g_bms[RT_MAX_BMS];

static int rt_ensure_lib(void) {
  if (g_lib) return 1;
  return FT_Init_FreeType(&g_lib) == 0;
}

long rt_font_load(const unsigned char* data, long size) {
  if (!rt_ensure_lib() || !data || size <= 0 || size > 64L * 1024 * 1024) return 0;
  for (int i = 1; i < RT_MAX_FONTS; i++) {
    if (!g_faces[i]) {
      unsigned char* copy = (unsigned char*)malloc((size_t)size);
      if (!copy) return 0;
      memcpy(copy, data, (size_t)size);
      FT_Face face = NULL;
      if (FT_New_Memory_Face(g_lib, copy, (FT_Long)size, 0, &face) != 0) { free(copy); return 0; }
      g_faces[i] = face; g_face_data[i] = copy;
      return i;
    }
  }
  return 0;
}

long rt_font_free(long h) {
  if (h <= 0 || h >= RT_MAX_FONTS || !g_faces[h]) return 0;
  FT_Done_Face(g_faces[h]);
  free(g_face_data[h]);
  g_faces[h] = NULL; g_face_data[h] = NULL;
  return 0;
}

long rt_font_glyphs(long h) {
  if (h <= 0 || h >= RT_MAX_FONTS || !g_faces[h]) return 0;
  return (long)g_faces[h]->num_glyphs;
}

long rt_shape(long font, long px, const char* utf8) {
  if (font <= 0 || font >= RT_MAX_FONTS || !g_faces[font] || !utf8) return 0;
  long bytes = (long)strlen(utf8);
  if (bytes <= 0 || bytes > 1L << 20) return 0;
  FT_Face face = g_faces[font];
  if (FT_Set_Pixel_Sizes(face, 0, (FT_UInt)px) != 0) return 0;

  // SheenBidi resolves the paragraph; its line runs are already in visual order.
  SBCodepointSequence seq = { SBStringEncodingUTF8, (void*)utf8, (SBUInteger)bytes };
  SBAlgorithmRef alg = SBAlgorithmCreate(&seq);
  if (!alg) return 0;
  SBParagraphRef par = SBAlgorithmCreateParagraph(alg, 0, UINT32_MAX, SBLevelDefaultLTR);
  if (!par) { SBAlgorithmRelease(alg); return 0; }
  SBLevel base = SBParagraphGetBaseLevel(par);
  SBLineRef line = SBParagraphCreateLine(par, 0, (SBUInteger)bytes);
  if (!line) { SBParagraphRelease(par); SBAlgorithmRelease(alg); return 0; }
  SBUInteger nruns = SBLineGetRunCount(line);
  const SBRun* runs = SBLineGetRunsPtr(line);

  hb_font_t* hbf = hb_ft_font_create(face, NULL);
  if (!hbf) { SBLineRelease(line); SBParagraphRelease(par); SBAlgorithmRelease(alg); return 0; }

  int slot = 0;
  for (int i = 1; i < RT_MAX_RUNS; i++) if (!g_runs[i].info) { slot = i; break; }
  if (!slot) { hb_font_destroy(hbf); SBLineRelease(line); SBParagraphRelease(par); SBAlgorithmRelease(alg); return 0; }

  unsigned cap = (unsigned)bytes + 8;
  hb_glyph_info_t* infos = (hb_glyph_info_t*)malloc(cap * sizeof(hb_glyph_info_t));
  hb_glyph_position_t* poss = (hb_glyph_position_t*)malloc(cap * sizeof(hb_glyph_position_t));
  if (!infos || !poss) { free(infos); free(poss); hb_font_destroy(hbf); SBLineRelease(line); SBParagraphRelease(par); SBAlgorithmRelease(alg); return 0; }
  unsigned count = 0;
  long width = 0;

  for (SBUInteger r = 0; r < nruns; r++) {
    long bstart = (long)runs[r].offset, blen = (long)runs[r].length;
    hb_buffer_t* buf = hb_buffer_create();
    hb_buffer_add_utf8(buf, utf8, (int)bytes, (unsigned)bstart, (int)blen);
    hb_buffer_guess_segment_properties(buf);
    if (runs[r].level & 1) hb_buffer_set_direction(buf, HB_DIRECTION_RTL);
    hb_shape(hbf, buf, NULL, 0);
    unsigned gn; hb_glyph_info_t* gi = hb_buffer_get_glyph_infos(buf, &gn);
    hb_glyph_position_t* gp = hb_buffer_get_glyph_positions(buf, &gn);
    if (count + gn > cap) {
      cap = (count + gn) * 2;
      hb_glyph_info_t* ni = (hb_glyph_info_t*)realloc(infos, cap * sizeof(hb_glyph_info_t));
      hb_glyph_position_t* np = (hb_glyph_position_t*)realloc(poss, cap * sizeof(hb_glyph_position_t));
      if (!ni || !np) { free(ni ? ni : infos); free(np ? np : poss); hb_buffer_destroy(buf); hb_font_destroy(hbf); SBLineRelease(line); SBParagraphRelease(par); SBAlgorithmRelease(alg); return 0; }
      infos = ni; poss = np;
    }
    for (unsigned g = 0; g < gn; g++) {
      infos[count] = gi[g];  // cluster is already absolute: item_offset was passed to hb
      poss[count] = gp[g];
      width += gp[g].x_advance;
      count++;
    }
    hb_buffer_destroy(buf);
  }

  hb_font_destroy(hbf);
  SBLineRelease(line); SBParagraphRelease(par); SBAlgorithmRelease(alg);

  if (count == 0) { free(infos); free(poss); return 0; }
  g_runs[slot].info = infos; g_runs[slot].pos = poss; g_runs[slot].n = count;
  g_runs[slot].rtl = (base & 1) ? 1 : 0; g_runs[slot].width = width; g_runs[slot].font = font;
  return slot;
}

long rt_run_free(long h) {
  if (h <= 0 || h >= RT_MAX_RUNS || !g_runs[h].info) return 0;
  free(g_runs[h].info); free(g_runs[h].pos);
  memset(&g_runs[h], 0, sizeof(rt_run));
  return 0;
}

long rt_run_len(long h)    { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info) ? (long)g_runs[h].n : 0; }
long rt_run_width(long h)  { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info) ? g_runs[h].width : 0; }
long rt_run_rtl(long h)    { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info) ? g_runs[h].rtl : 0; }
long rt_run_gid(long h, long i)  { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info && i >= 0 && i < (long)g_runs[h].n) ? (long)g_runs[h].info[i].codepoint : 0; }
long rt_run_xadv(long h, long i) { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info && i >= 0 && i < (long)g_runs[h].n) ? (long)g_runs[h].pos[i].x_advance : 0; }
long rt_run_xoff(long h, long i) { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info && i >= 0 && i < (long)g_runs[h].n) ? (long)g_runs[h].pos[i].x_offset : 0; }
long rt_run_yoff(long h, long i) { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info && i >= 0 && i < (long)g_runs[h].n) ? (long)g_runs[h].pos[i].y_offset : 0; }
long rt_run_cluster(long h, long i) { return (h > 0 && h < RT_MAX_RUNS && g_runs[h].info && i >= 0 && i < (long)g_runs[h].n) ? (long)g_runs[h].info[i].cluster : 0; }

// Line metrics in 26.6: ascent is positive up, descent negative.
long rt_font_ascent(long font, long px) {
  if (font <= 0 || font >= RT_MAX_FONTS || !g_faces[font]) return 0;
  if (FT_Set_Pixel_Sizes(g_faces[font], 0, (FT_UInt)px) != 0) return 0;
  return (long)g_faces[font]->size->metrics.ascender;
}
long rt_font_descent(long font, long px) {
  if (font <= 0 || font >= RT_MAX_FONTS || !g_faces[font]) return 0;
  if (FT_Set_Pixel_Sizes(g_faces[font], 0, (FT_UInt)px) != 0) return 0;
  return (long)g_faces[font]->size->metrics.descender;
}
long rt_font_height(long font, long px) {
  if (font <= 0 || font >= RT_MAX_FONTS || !g_faces[font]) return 0;
  if (FT_Set_Pixel_Sizes(g_faces[font], 0, (FT_UInt)px) != 0) return 0;
  return (long)g_faces[font]->size->metrics.height;
}

// Rasterize a glyph of a shaped run into an A8 bitmap handle. Bearings in pixels (top: distance
// from baseline to bitmap top, positive up).
long rt_glyph_render(long run, long i) {
  if (run <= 0 || run >= RT_MAX_RUNS || !g_runs[run].info || i < 0 || i >= (long)g_runs[run].n) return 0;
  FT_Face face = g_faces[g_runs[run].font];
  if (!face) return 0;
  if (FT_Load_Glyph(face, (FT_UInt)g_runs[run].info[i].codepoint, FT_LOAD_RENDER) != 0) return 0;
  FT_GlyphSlot g = face->glyph;
  int w = (int)g->bitmap.width, hgt = (int)g->bitmap.rows;
  for (int s = 1; s < RT_MAX_BMS; s++) {
    if (!g_bms[s].px) {
      size_t sz = (size_t)(w > 0 && hgt > 0 ? w * hgt : 1);
      unsigned char* px = (unsigned char*)calloc(sz, 1);
      if (!px) return 0;
      if (w > 0 && hgt > 0) {
        if (g->bitmap.pixel_mode == FT_PIXEL_MODE_GRAY && g->bitmap.pitch == w) {
          memcpy(px, g->bitmap.buffer, (size_t)(w * hgt));
        } else {
          for (int y = 0; y < hgt; y++)
            for (int x = 0; x < w; x++) {
              const unsigned char* row = g->bitmap.buffer + (size_t)y * (g->bitmap.pitch < 0 ? -g->bitmap.pitch : g->bitmap.pitch);
              unsigned char v = 0;
              if (g->bitmap.pixel_mode == FT_PIXEL_MODE_GRAY) v = row[x];
              else if (g->bitmap.pixel_mode == FT_PIXEL_MODE_MONO) v = (row[x >> 3] & (0x80 >> (x & 7))) ? 255 : 0;
              px[(size_t)y * (size_t)w + (size_t)x] = v;
            }
        }
      }
      g_bms[s].px = px; g_bms[s].w = w; g_bms[s].h = hgt;
      g_bms[s].left = g->bitmap_left; g_bms[s].top = g->bitmap_top;
      return s;
    }
  }
  return 0;
}

long rt_bm_w(long h)    { return (h > 0 && h < RT_MAX_BMS && g_bms[h].px) ? g_bms[h].w : 0; }
long rt_bm_h(long h)    { return (h > 0 && h < RT_MAX_BMS && g_bms[h].px) ? g_bms[h].h : 0; }
long rt_bm_left(long h) { return (h > 0 && h < RT_MAX_BMS && g_bms[h].px) ? g_bms[h].left : 0; }
long rt_bm_top(long h)  { return (h > 0 && h < RT_MAX_BMS && g_bms[h].px) ? g_bms[h].top : 0; }
long rt_bm_px(long h, long x, long y) {
  if (h <= 0 || h >= RT_MAX_BMS || !g_bms[h].px || x < 0 || y < 0 || x >= g_bms[h].w || y >= g_bms[h].h) return 0;
  return (long)g_bms[h].px[(size_t)y * (size_t)g_bms[h].w + (size_t)x];
}
long rt_bm_free(long h) {
  if (h > 0 && h < RT_MAX_BMS && g_bms[h].px) { free(g_bms[h].px); memset(&g_bms[h], 0, sizeof(rt_bm)); }
  return 0;
}

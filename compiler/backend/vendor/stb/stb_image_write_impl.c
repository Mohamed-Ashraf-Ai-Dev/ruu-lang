// The one translation unit that compiles stb_image_write. Same arrangement as stb_image_impl.c: the
// header is vendored unmodified and this file exists only so the implementation is built once, with
// STBI_WRITE_NO_STDIO left at its default so stbi_write_png_to_mem (the bytes, not a file) is available.
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

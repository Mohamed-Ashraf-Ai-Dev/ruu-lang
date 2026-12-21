/* The implementation unit for the vendored stb_image_write (public domain, v1.19, LICENSE in this
 * directory). It is a separate translation unit from stb_image_impl.c because the two headers define
 * different symbols; the archive is one either way.
 *
 * The stdio entry points (stbi_write_png and friends) are compiled but never called from the runtime:
 * img::encode_png goes through stbi_write_png_to_func and a growing buffer, so the result is bytes
 * and the Android and wasm targets need no stdio. */
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

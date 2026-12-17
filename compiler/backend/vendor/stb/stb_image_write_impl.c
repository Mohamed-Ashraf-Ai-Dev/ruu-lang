// The one translation unit that compiles stb_image_write. Same arrangement as stb_image_impl.c: the
// header is vendored unmodified and this file exists only so the implementation is built once.
//
// STBI_WRITE_NO_STDIO IS REQUIRED, not a size optimisation. The header includes <stdio.h> and declares
// the FILE* writers whenever that macro is absent, and the freestanding Android translation unit has no
// system headers at all - the archive build for aarch64-linux-android died on
// "stb_image_write.h:243:10: fatal error: 'stdio.h' file not found". Nothing here wants a FILE*: the
// encoder is reached through stbi_write_png_to_mem, which is declared outside the guard and returns the
// PNG in memory. So the file variant is compiled out on every target rather than stubbed on one.
#define STBI_WRITE_NO_STDIO
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

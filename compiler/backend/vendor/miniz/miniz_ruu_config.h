// The one place the configuration of this vendored miniz lives.
//
// vendor/miniz/build.sh compiles miniz.c with -include miniz_ruu_config.h, and the runtime glue in
// compiler/backend/llvm.js includes this same header before miniz.h. One file with two readers is
// the point: these macros change struct layouts, not just behaviour. mz_zip_archive holds FILE*
// members only when MINIZ_NO_STDIO is NOT defined, so a translation unit that disagrees with the
// archive about it reads fields at the wrong offsets and writes a corrupt archive instead of
// failing to link. A build that cannot drift is worth a header.
//
// MINIZ_NO_STDIO   no file I/O: every zip:: entry point takes bytes and returns bytes, and the
//                  freestanding Android build has no stdio to link against.
// MINIZ_NO_TIME    no clock in a header: a gzip stream and a zip entry are then the same bytes on
//                  every backend and every run (mtime 0, zip entries dated 1979), which is what
//                  lets tests/zip.test.js compare host, wasm and Android output byte for byte.
// MINIZ_NO_ZLIB_COMPATIBLE_NAMES  drop the zlib aliases (#define compress mz_compress and
//                  friends): they rewrite identifiers in the including file, and this runtime has
//                  a local variable called 'compress' in the sha256 code.
#ifndef RUU_MINIZ_CONFIG_H
#define RUU_MINIZ_CONFIG_H
#define MINIZ_NO_STDIO 1
#define MINIZ_NO_TIME 1
#define MINIZ_NO_ZLIB_COMPATIBLE_NAMES 1
#endif

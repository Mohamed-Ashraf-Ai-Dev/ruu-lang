# zpack

An archiver, in Ruu. It packs a directory tree into one file, lists it, verifies it, and gets it
back out byte for byte.

It exists to do a job with the C ABI's out-parameter stack, which until now had one caller
(`examples/miniz-ffi`) and no application. Compression is the reason that stack exists: a
compressor returns a buffer and writes the buffer's length through a pointer, and the buffer holds
NUL bytes by nature. A `-> owned string` return stops at the first NUL and hands the program a
fragment with exit code 0. zpack declares both directions the other way round:

```ruu
extern "C" fn tdefl_compress_mem_to_heap(src: bytes, out_len: &mut int64, flags: int64) -> owned bytes(out_len);
extern "C" fn tinfl_decompress_mem_to_heap(src: bytes, out_len: &mut int64, flags: int64) -> owned bytes(out_len);
```

The length comes back through the named `&mut int64` and the buffer as `owned bytes` of exactly that
length. The program checks the two agree before it writes an archive, because a disagreement means
the declaration and the library do not match and the archive would be built on a lie.

## Use it

```sh
node bin/ruu.js build apps/zpack/zpack.ruu --backend=llvm \
  --link=compiler/backend/vendor/miniz/libminiz-host.a --cap=args --out=build
# build the archive once if the tree has none: sh compiler/backend/vendor/miniz/build.sh

build/program pack src -o tree.zp     # pack every file under src
build/program list tree.zp            # name, method, raw -> packed
build/program verify tree.zp          # decompress every entry, check its sha256
build/program unpack tree.zp -d out   # write the files, then re-read and hash each one
build/program info tree.zp            # totals and the archive's own sha256
```

`fs::` is rooted where the program is started (`--fs-root` pins another root at build time), so
run it from the directory you want it to see.

## The archive

```
"ZPK1"                 4 bytes
u32  record count
per record:
  u16 name length, name bytes (relative path, '/' separated, UTF-8)
  u8  method: 0 stored, 1 deflate
  u64 raw length
  u64 packed length
  32  sha256 of the raw bytes
  packed bytes
```

Little endian throughout, written with `binio`. A file that does not get smaller is stored. The
listing is sorted at each level, so two packs of one tree produce the same archive byte for byte,
and the pack prints the archive's sha256.

## What is verified, and how

`sh apps/zpack/proof.sh` runs all of it on the host and exits nonzero on the first failure:

| check | what it shows |
|---|---|
| `ruu test` (6 tests) | the format, on the interpreter, with no C: a bad magic, a truncated record, a stored entry round trip, one changed byte caught by the digest, the encoder's recorded lengths surviving a decode, the flag reader |
| build, then pack a real tree | 8 files, 1,189,827 bytes: a 425 KB pattern, a 516 KB `.a` archive, a PNG, three docs, an Arabic-named file, an empty file |
| `verify` | every entry decompresses and every sha256 matches |
| `unpack` + `diff -r` | the unpacked tree is identical to the source, byte for byte, after the program re-read and re-hashed every file it wrote |
| `oracle.mjs` | node's own `zlib.inflateRawSync` and `crypto.createHash('sha256')` read the archive with no shared code and agree: 8/8 entries, 0 bad |
| one flipped byte | `verify` refuses the archive and names the entry |
| pack twice | the same sha256 both times |

Run on 2026-12-20 at main `0f8ad12b` (rebased), zig 0.17.1: PASS. 8 files, 1,189,827 bytes raw ->
241,643 bytes packed, archive 242,182 bytes (`ratio 20%`), archive sha256
`4713fa0a9f75971e0d88ed819bebf8aec5c71130d0d8f6aa74cb034e894c3091`, and the same sha256 from
both packs.

## Limits, stated

- **llvm only.** `extern "C"` is the native backend's boundary: `ruu run` traps at the call,
  `--backend=js` and `--backend=wasm` refuse the build by name. This program is therefore one
  backend, and the proof above is that one backend.
- The whole archive is built in memory, and an entry is decompressed whole, so the largest file it
  can handle is bounded by memory. A streaming reader needs miniz's `mz_deflate` stream API, which
  takes a struct by pointer and is not something the C ABI carries yet (see the gap list).
- No timestamps, permissions or symlinks: a member is a name and bytes. A symlink in the tree is
  skipped (only regular files are packed).
- No encryption and no multi-volume archives. It is an archiver, not a backup tool.
- One compressor level (miniz's `TDEFL_DEFAULT_MAX_PROBES` = 128). miniz is not zlib at level 9: on
  the three docs above it reaches about 38% where zlib reaches about 30%.

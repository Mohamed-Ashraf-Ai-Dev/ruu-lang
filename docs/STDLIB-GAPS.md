# What is still thin

A running record of where the standard library does not yet carry a real program, module by
module, updated as gaps close. The rule for this file: every line is either **closed** with the
commit that closed it, or **open** with what a program cannot do today. A module that is fine gets
one line saying so, so the absence of a gap is as visible as the gap.

Last inventory: 401 functions across 23 `std/` modules, plus the bundled Ruu modules below. The registry
test in tests/stdlib_registry.test.js asserts this number, so it is a count and not an estimate.
Counts come from `reg.define(` in `std/*.js` and `pub fn` in `compiler/stdruu/*.ruu`.

## Closed since this work started

| What | Where | Commit |
|---|---|---|
| A js-backend call this backend cannot run is now a located build error instead of a program that compiles and dies: the 66 trapped functions (sql 19, text 23, sdl3 7, rx 5, img 6, the archive half of mz 6) are refused at the program's own call sites, measured by a sweep of all 337 zero-value-callable natives (110 refused = 42 before + 66 + the two `close` calls that answered success, 220 ran, 7 errored, 0 traps); the 21 functions that answer a named `Err` (`sql::open`/`exec`/`prepare`, `net::tcp_*`/`ws_*`, `mz::open`/`read`/`create`/`add`/`finish`, `rx::compile`/`match`) keep compiling, and a stdruu module that wraps a refused family (`import zip;` calling only `gzip`) still builds because modules compile whole | `compiler/backend/js.js`, `std/network.js`, `compiler/backend/runtime.js`, `tests/std_backend_refusals.test.js` | 76f1128 |
| `net::tcp_connect` answers `std::bad_arg` for a bad port and the browser build answers `net::unsupported_backend`: one condition, one code, and a test that reads the documented net codes against the strings the implementations raise, both directions | `compiler/backend/llvm.js`, `compiler/backend/runtime.js`, `tests/net_timeout.test.js` | 53e0f5f |
| `net::` waits: `net::http_get_ms`, `net::http_post_ms` and `net::https_get_ms` on all four surfaces, the wait on the socket, `net::timeout` replaced by `std::timeout` with the wait in the message | `std/network.js`, `compiler/backend/runtime.js`, `compiler/backend/llvm.js`, `tests/net_timeout.test.js` | c58671c |
| The std differential's hand-kept list of accepted llvm natives replaced by a check that a lowering name has a C body in `RUU_RT_C`; it had drifted, reporting `fs::read_range` and `io::flush` as unimplemented. The coverage floor now measures the unfiltered reachable set | `tests/std_differential.test.js` | 6fe9e0b |
| `float::` reduced to the 21 exact functions; the 17 transcendentals moved to pure Ruu `fmath`, bit-identical on all four backends | `std/float.js`, `compiler/stdruu/fmath.ruu` | 8886549 |
| `fmath::pow` returned NaN for every infinite exponent (found by the new pin fixture) | `compiler/stdruu/fmath.ruu` | 8886549 |
| `path::` (9 functions) and `rand::` (6) added, lowered on all four backends | `std/path.js`, `std/rand.js` | 5ed009f |
| Priority queue: `heap` with O(log n) push/pop, stable ties, O(n log k) top_k | `compiler/stdruu/heap.ruu` | 1723658 |
| Civil dates: day numbers, weekday, month arithmetic with clamping, ISO week, format/parse | `compiler/stdruu/calendar.ruu` | 0157af1 |
| Atomic file writes, recursive walk, byte copy, tree removal | `compiler/stdruu/files.ruu` | c750633 |
| CSV parse and format (RFC 4180) | `compiler/stdruu/csv.ruu` | 3fb0ba7 |
| Grapheme clusters in pure Ruu, with the Arabic cases | `compiler/stdruu/unicode.ruu`, `tests/stdruu/unicode_graphemes.ruu` | 9c86486, fixture 66a78c5 |
| The optional-return shape pinned by a fixture: a function returning `?T` from a match crashed llvm and trapped on wasm until 385a911 | `tests/stdruu/option_return.ruu` | 66a78c5 |
| `os::sleep`, `os::platform` and `io::flush` on all four backends (a wasm sleep returns at once, stated in STDLIB.md); both `VALUE_ONLY` lists resynced, 35 plain-returning functions had been missing from them | `std/os.js`, `std/io.js`, `compiler/backend/runtime.js` | 23fb015 |
| `os::cwd`, `os::home_dir`, `os::cpu_count` and `os::monotonic_ms` on all four backends, each answer checked against the process that produced it (the directory the test spawns in, the home the test sets, the count `/sys/devices/system/cpu/online` names, a clock that moved): wasm answers `Err(os::no_cwd)` and 1 cpu as stated differences | `std/os.js`, `compiler/backend/runtime.js`, `compiler/backend/llvm.js`, `tests/os_platform.test.js` | 54a8055 |
| `fs::temp_dir` and `fs::temp_file` on all four backends: the temp directory inside the sandbox root (app-private storage on Android), exclusive creation so two runs cannot share a name, a slash in the prefix refused, and nothing deleted at exit; the test asserts the directory, a round trip, an escape refused and the files still present after the process exits. `fs::temp_cleanup` empties it and answers the count, files and links only | `std/filesystem.js`, `compiler/backend/runtime.js`, `compiler/backend/llvm.js`, `tests/fs_temp.test.js` | 83fc289 |
| `files::list_meta` and `files::list_meta_follow`: one directory as `Entry{name, kind, size}`, the entry's own name, the root not in its own listing, links as links until the following listing, and a link out of the sandbox root still a link there. Byte-wise order on the UTF-8 bytes of the name on all four backends, pinned by a pair where UTF-8 and UTF-16 orders disagree, with the UTF-16 order asserted as the other one so the fixture discriminates | `compiler/stdruu/files.ruu`, `tests/fs_list_meta.test.js` | c803119 |
| The `stdruu files_tree` wasm skip removed: its allowlist reason was "wasm32-wasi has no filesystem in this runtime", which the sandbox made false, so the fixture now runs 4/4 and the reason is gone from `tests/skip-allowlist.txt` instead of reworded | `tests/stdruu_ext.test.js`, `tests/skip-allowlist.txt` | c20f08b |
| The skip allowlist swept, and made self-checking: every entry examined against the capability it names. "no chrome on this machine" had expired - Chrome is at /usr/bin/google-chrome and the two suites it was skipping run 5/5 (2 in `backend-html.test.js`, 3 in `web_ui.test.js`) - so the entry is deleted rather than reworded. The two Android entries stand, and every surviving entry now carries a `probe:` the gate runs on every invocation: the attempt the reason says would fail (`d8 --version`, `javac -version`, an SDK dir, an `android.jar`), printed each run, and a present capability fails the gate naming the entry to delete. An entry with no probe, or an unknown probe id, is a failure rather than an entry | `tools/skip-gate.mjs`, `tests/skip-allowlist.txt`, `tests/skip_gate_probes.test.js` | bf24eb7 |
| `fs::temp_cleanup` on the js backend answered `Err(fs::not_found)` on a root that had not used the temp directory yet, where the interpreter and both native backends answered `Ok(0)` and created the directory: the js backend carried its own copy of the temp-dir logic. The three temp natives now share one helper, and the unused-root case is a fixture on all four backends | `compiler/backend/runtime.js`, `tests/fs_temp.test.js`, `docs/STDLIB.md` | acdde3c |
| `tests/std_differential.test.js`: the six names it reported are answers about the run rather than about the program - `os::cwd`, `fs::temp_dir`, `fs::temp_file` and `fs::read_link` answer with the scratch directory the run is in, or a path built inside it, and the two sides get different scratch directories by design. Each side's own directory is normalised to `<root>` for those four, so the answer is compared on shape and everything else in it still has to match; `os::monotonic_ms` joins `time::now` in SKIP because a clock has no fixed answer. A permanent control asserts the normalisation is narrow (a different suffix, index, name, error code or count still fails), and breaking the js temp dir path was shown to turn the sweep red through it | `tests/std_differential.test.js` | acdde3c |

| Unicode normalization: `nfc::nfd`, `nfc::nfc`, `nfc::is_nfc` in pure Ruu, tables generated from the UCD (ccc, recursive decompositions, composition pairs minus the exclusions), Hangul algorithmic; the four easy-to-skip cases pinned | `compiler/stdruu/nfc.ruu`, `compiler/backend/gen_nfc_tables.mjs`, `tests/stdruu/nfc_forms.ruu` | 3e69fcf |

| Case-insensitive compare and search: `casefold::eq_ignore_case`, `contains_ignore_case`, `find_ignore_case`, `fold` in pure Ruu on simple case folding generated from CaseFolding.txt; the host-dependent cases pinned, plus a full-range sweep of `to_lower`/`to_upper` that agrees on all four backends | `compiler/stdruu/casefold.ruu`, `compiler/backend/gen_casefold_tables.mjs`, `tests/stdruu/casefold_forms.ruu`, `tests/stdruu/case_sweep.ruu` | 136b190 |

| Window and video: `sdl::init`/`quit`/`driver_count`/`driver_name`/`current`/`version`/`error` over the vendored SDL3 3.4.22, built by the vendor's own `build.sh` through zig cc with a committed configuration and no CMake at build time (14 MB subset: the 230 sources its own build compiles, the headers they include, the public include tree and the 46 X11 headers the driver needs). Proven by a real program, `examples/sdl/drivers.ruu`, that builds through the llvm backend and prints four compiled-in drivers (x11, offscreen, dummy, evdev) with `SDL_VIDEODRIVER=offscreen` initialising and `sdl::current()` answering `offscreen` at version 3.4.22; with no driver named it fails with SDL's own `No available video device`. X11 is loaded through `SDL_x11dyn.c`'s dlopen table, not linked. **HOST ONLY, and a window is a gap rather than a claim**: the vendor has no Android or wasm configuration (SDL3's browser target is Emscripten, not wasi; its Android build expects the NDK), and no display exists here, so nothing has opened a window | `compiler/backend/vendor/sdl3`, `compiler/stdruu/sdl.ruu`, `compiler/backend/llvm.js`, `examples/sdl/drivers.ruu`, `tests/sdl.test.js`, `tests/sdl3_vendor.test.js` | bc17346 |

| Regex: `regex::compile`/`compile_with` and `find`/`find_all`/`replace_all` over the vendored PCRE2 10.45, built through its documented no-autotools path (no configure, no CMake, no generated header) into four archives in 28 s; the dialect is PCRE2 syntax with a measured table of the ten constructs ECMAScript rejects, and the interpreter and js backend refuse with `rx::unsupported_backend` rather than running node's engine and matching differently; `\w`/`\d`/`\b` are ASCII on every backend because `PCRE2_UCP` is off, so a Unicode class is asked for with `\p{L}`. Host and wasm run the same program to the same output, and Android is proven on an emulator (CI run 48867713591 at c389a7ed, evidence artifact device-tests-evidence: records=3, arabic_word=true, arabic_w=false, masked=a#b#c#, digits=3, bad_pattern=regex::bad_pattern - the \p{L} yes and the \w no are the pair that says PCRE2_UCP is off in the device build as it is on the host) | `compiler/backend/vendor/pcre2`, `compiler/stdruu/regex.ruu`, `compiler/backend/llvm.js`, `compiler/backend/wasm.js`, `examples/regex/scan.ruu`, `tests/regex.test.js` | 3a56c8d |

| Compression: `zip::gzip`, `zip::gunzip`, `zip::zlib`, `zip::deflate`, `zip::inflate` and zip archives (`zip::open`/`zip::archive`) over the vendored miniz, linked by the llvm backend (host, both Android ABIs) and by the wasm backend, so host, wasm and Android run the same C; gzip's header and CRC32/ISIZE trailer are written and read around miniz's raw deflate because miniz has no gzip container, and a bad trailer is `zip::truncated`/`zip::bad_data` rather than wrong bytes; `MINIZ_NO_TIME` keeps the clock out so the compressed bytes are identical on every backend, which `tests/zip.test.js` compares byte for byte between host and wasm. the five stream functions work on all four backends (node's zlib on the interpreter and the js backend, a different encoder of the same format, so no test compares compressed bytes across that line), while the archive functions answer `zip::unsupported_backend` there because a zip central directory is miniz's reader; Android is proven on an emulator (CI run 48867713591 at c389a7ed, evidence artifact device-tests-evidence: gunzip bytes=114 with the host's own sha256, roundtrip=true, zip_count=2, z1.txt 6 and z2.txt 15, truncated=zip::truncated - the phone decompressed to the bytes the host build produces) | `compiler/backend/vendor/miniz`, `compiler/stdruu/zip.ruu`, `compiler/backend/llvm.js`, `compiler/backend/wasm.js`, `examples/zip/gunzip.ruu`, `tests/zip.test.js` | a84f160 |

| `http`: the whole reply instead of just a 2xx body - `Response{version, status, reason, headers, body:bytes}`, `parse`, `header`, `headers`, `body_text`, `get`, `post`, `get_ms`, `post_ms`, chunked decoded, the parser in Ruu so all backends agree. The transport is one internal native (`net::_fetch_raw`) that judges nothing; `net_call`/`httpCall`/`netCallRaw` split the same way, so the public net:: functions keep their exact behaviour | `compiler/stdruu/httpmsg.ruu`, `compiler/stdruu/http.ruu`, `std/network.js`, `compiler/backend/runtime.js`, `compiler/backend/llvm.js`, `tests/stdruu/http_parse.ruu`, `tests/network.test.js` | 2a88f95, and 01ef11a for the split: the parser is its own module (`httpmsg`), so a wasm program builds it and `http` adds the transport |

## Table provenance

Every generated table in the tree comes from a committed generator over a named UCD version, and the
version is in the generated file's own header. As of this batch:

| Table | Generated by | UCD |
|---|---|---|
| case tables (`compiler/backend/unicode_case.js`) | `gen_unicode_case_ucd.mjs` | 17.0.0 |
| `nfc` (`compiler/stdruu/nfc_data.ruu`) | `gen_nfc_tables.mjs` | 17.0.0 |
| `casefold` (`compiler/stdruu/casefold_data.ruu`) | `gen_casefold_tables.mjs` | 17.0.0 |
| `unicode` grapheme tables (`compiler/stdruu/unicode_data.ruu`) | `gen_unicode_grapheme.mjs` | 17.0.0 |

Stage two is done for nfc and casefold: both moved from 16.0.0 to 17.0.0, and the diff before
generating showed additions only (ccc +34 code points, fold +28, 0 changed, 0 removed in both), so
nothing a program could already produce changed. Stage two is complete: the grapheme tables
moved to 17.0.0 too, as its own batch. 17.0 narrows Extended_Pictographic from 3,537 to 2,848 code
points, so 689 characters that were one cluster in 16.0 (chess symbols, plain playing cards, mahjong
tiles and a tail of symbols) are two under 17.0 rules; RGI emoji keep the property and their
sequences still join. `tests/stdruu/grapheme_versions.ruu` pins both sides and CHANGELOG.md names
the change. Every generated table in the tree is now on UCD 17.0.0. `gen_unicode_case.mjs` is kept as an independent cross-check: it reads
the same case tables out of the JavaScript engine, and `tests/std_unicode_case.test.js` requires the
two generators to agree.

## Open

### Thin, in the order I would take them

- **net (14).** No timeouts, no TLS story. `net::http_get`/`https_get`/`http_post` exist but a
  program cannot bound how long they take, and there is no statement of what https actually does.
  This is its own piece of work: timeouts that cancel, and a TLS answer that is stated rather than
  assumed, or an explicit "cannot do it" instead of a socket that talks plaintext.
- **os (5).** `args`, `env`, `exit`, `sleep`, `platform`. Still no `os::cwd`, no `os::home_dir`,
  no `os::cpu_count`, no monotonic clock. A wasm build has no blocking sleep: that limitation is
  stated in STDLIB.md rather than hidden.
- **binary (20) plus `binio`.** Little endian, LEB128 varint with zigzag and crc32 now live in the
  pure-Ruu `binio` module, so a file format or a frame can be read and written. Deflate and gzip are
  closed (see the row above: `zip::`), so an HTTP body with `Content-Encoding: gzip` decodes. Still
  missing: no base32, no bit-level read/write cursor.
- **io (7).** `print`, `print_line`, `eprint`, `eprint_line`, `read_line`, `read_all`, `flush`.
  No binary read/write from a file descriptor, no buffered reader for a large file.
- **string (45).** The listed gaps are closed: normalization, case-insensitive compare and search, `split_whitespace`, `trim_matches`, `insert` and `remove` all exist now (see above and the `nfc` and `casefold` sections). Still missing: nothing that a program calls early; the remaining wants are `string::format` beyond the int form, and a `trim_matches`-style predicate variant that takes a function.
  Grapheme clusters live in `unicode`, normalization in `nfc`, case-insensitive compare and search
  in `casefold` (see above). Out of scope for now, with the reason: full case folding
  (CaseFolding.txt status F, where one letter becomes two) and the Turkic mappings (status T) are
  not what a program reaches for before the functions above, and adding them changes what
  `fold` promises; NFKC/NFKD are compatibility normalization, a different transformation from the
  NFC/NFD the string row asked for, and neither is called before the plain ones.
- **json (23).** `parse`, `stringify`, `stringify_pretty`, `get`, `at`, the typed accessors and the
  constructors are all there. Missing: mutation (`set`/`remove`/`merge`), a path that writes, and
  anything for a file too large to hold as a tree.
- **image (8).** `decode`, `width`, `height`, `px`, `blit`, `blit_rect`, `blit_rect_scaled`, `free`.
  No encode/save, no resize/filter, no pixel format conversion.
- **rand (6).** `seed`, `int_in`, `pick`, `float01`, `bool`, `shuffle_int`. No float range, no
  `shuffle` for strings or arbitrary values, no byte fill, no stated distribution beyond uniform.
- **process (2).** `run`, `spawn`. No capture of stdout/stderr, no timeout, no kill, no wait with a
  status. A program cannot supervise what it starts.
- **time (13).** Clock and formatting; the date arithmetic now lives in `calendar`. Still no
  duration type, no monotonic instant, no parsing of times other than ISO.
- **reflect (2).** `field_names`, `variant_name`. Thin by nature; note it and move on.

### Fine as they are

- **math (41)** integers, decimals, money, the exact division and remainder family. No gap found.
- **collections (51)**, plus `colls` (57), `iter` (35) and `heap` in Ruu. The map/set natives are
  O(1) and tested; the Ruu side has the algorithms a program writes by hand.
- **sqlite (24)**, **fs (19)** with `files` on top, **path (9)**, **testing (11)**, **core (15)**.
- **text (23)** is not a string-helper module: it is the font and shaping surface (`font_load`,
  `shape`, the `run_*` accessors, glyph rendering). It is as wide as a font engine needs to be.

## How this file is kept

Every batch of library work ends by adding its closed row and updating the open list, so the
distance to "everything" is a list that shrinks rather than a feeling.

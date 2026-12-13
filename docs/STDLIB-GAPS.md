# What is still thin

A running record of where the standard library does not yet carry a real program, module by
module, updated as gaps close. The rule for this file: every line is either **closed** with the
commit that closed it, or **open** with what a program cannot do today. A module that is fine gets
one line saying so, so the absence of a gap is as visible as the gap.

Last inventory: 413 functions across 24 `std/` modules, plus the bundled Ruu modules below. The
registry test in tests/stdlib_registry.test.js asserts this number, so it is a count and not an
estimate. Counts come from `reg.define(` in `std/*.js` and `pub fn` in `compiler/stdruu/*.ruu`.

**Last verified against the tree at `88059fa3`, 13 December 2026, and re-checked at `b73f0459` after the rebase onto main `9787c675`** - the files this check reads (`std/signatures.js`, `std/*.js`, `compiler/stdruu/*.ruu`) are byte-identical between the two bases, so every count and every absence below still holds; `compiler/backend/llvm.js` and `runtime.js` moved under it with unrelated work. The date and the commit are here because a gap list without them cannot be told from a stale one. How: every row below was checked
by counting the names registered for its prefix in `std/signatures.js` and the `pub fn` names in
`compiler/stdruu/*.ruu`, then grepping the tree for each name the row claimed was absent. A row that
says something is missing now says which search came back empty; a row that said a function was
absent when it is registered has been corrected. Three rows in this file were wrong on that date -
`net` had timeouts and a stated TLS story, `regex` was called missing with PCRE2 vendored and `rx::`
registered, and `os` was said to lack `cwd`, `home_dir`, `cpu_count` and a monotonic clock, all four
of which are in all four registration places - and each of them cost a lane an hour of building
something that already existed. That is why the date and the method are here: a gap list without them
cannot be told from a stale one.

## Closed since this work started

| What | Where | Commit |
|---|---|---|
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

| Compression: `zip::gzip`, `zip::gunzip`, `zip::zlib`, `zip::deflate`, `zip::inflate`, the checksums `zip::crc32` and `zip::adler32` (published check values asserted on all four backends), and zip archives (`zip::open`/`zip::archive`) over the vendored miniz, linked by the llvm backend (host, both Android ABIs) and by the wasm backend, so host, wasm and Android run the same C; gzip's header and CRC32/ISIZE trailer are written and read around miniz's raw deflate because miniz has no gzip container, and a bad trailer is `zip::truncated`/`zip::bad_data` rather than wrong bytes; `MINIZ_NO_TIME` keeps the clock out so the compressed bytes are identical on every backend, which `tests/zip.test.js` compares byte for byte between host and wasm. the five stream functions work on all four backends (node's zlib on the interpreter and the js backend, a different encoder of the same format, so no test compares compressed bytes across that line), while the archive functions answer `zip::unsupported_backend` there because a zip central directory is miniz's reader; Android is proven on an emulator (CI run 48867713591 at c389a7ed, evidence artifact device-tests-evidence: gunzip bytes=114 with the host's own sha256, roundtrip=true, zip_count=2, z1.txt 6 and z2.txt 15, truncated=zip::truncated - the phone decompressed to the bytes the host build produces) | `compiler/backend/vendor/miniz`, `compiler/stdruu/zip.ruu`, `compiler/backend/llvm.js`, `compiler/backend/wasm.js`, `examples/zip/gunzip.ruu`, `tests/zip.test.js` | a84f160 |

| `proc::run_output` / `proc::run_output_ms`: a child's stdout, stderr and exit code captured apart, with a deadline that kills and reaps the child (proved by the child's own marker file not appearing), 200 KB down each pipe without deadlock, `process::not_found` for a missing program on all three backends, and the child's `SIGPIPE` restored to its default so an inherited ignore does not leak a complaint into the captured stream | `compiler/stdruu/proc.ruu`, `std/process.js`, `compiler/backend/runtime.js`, `compiler/backend/llvm.js`, `tests/process_capture.test.js` | 519a4543 |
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

- **process.** CLOSED on 12 December 2026 by `519a4543`: `proc::run_output` and `proc::run_output_ms`
  capture both streams with the exit code, and the wait kills the child rather than abandoning it.
  The row before this one said `run` and `spawn` were all there was, and that was true when it was
  checked (`grep -o "'process::[a-z_]+'" std/signatures.js` answered exactly those two names). Still
  open and named: no environment or working-directory arguments, no way to kill a child this program
  started without a deadline, and no capture on Windows.
- **io (7).** `print`, `print_line`, `eprint`, `eprint_line`, `read_line`, `read_all`, `flush`.
  CHECKED: those seven and no others. No binary read or write on a file descriptor (the binary file
  paths are `fs::read_bytes`/`fs::write_bytes`, which take a path and read the whole file), and no
  buffered reader for a file too large to hold.
- **binary (21) plus `binio` (13).** Little endian, LEB128 varint with zigzag, and crc32 in the
  pure-Ruu `binio` module (`len u16_le_at u32_le_at u64_le_at varint_at unzigzag u16_le u32_le u64_le
  varint svarint crc32 crc32_le`). CHECKED: no `base32` anywhere in the tree (`base64` exists in
  `binary`), and no bit-level read or write cursor in `binio` or `binary`. Deflate and gzip are
  closed (`zip::`), and `http::body_text` decodes a `Content-Encoding: gzip` reply through
  `zip::gunzip` after the transport asked for it.
- **string (46).** CHECKED, and the two remaining wants are real: `string::format_int` is the only
  formatter (`grep "'string::format"` finds `format_int` and nothing else), and `string::trim_matches`
  takes a set of characters, not a predicate (`params: ['string', 'string']`), so a
  predicate-driven trim is still a hand-written loop. Normalization, case-insensitive compare and
  search, `split_whitespace`, `insert` and `remove` all exist (see the closed rows above and the
  `nfc` and `casefold` sections). Out of scope, with the reason: full case folding (CaseFolding.txt
  status F, where one letter becomes two) and the Turkic mappings (status T) change what `fold`
  promises, and NFKC/NFKD are a different transformation from the NFC/NFD the string row asked for.
- **json (23).** `parse`, `stringify`, `stringify_pretty`, `get`, `at`, the typed accessors and the
  constructors are all there. CHECKED: no `json::set`, `json::remove` or `json::merge` anywhere, so a
  program that edits a document builds a new tree by hand, and there is nothing for a file too large
  to hold as a tree.
- **img (8).** `decode`, `width`, `height`, `px`, `blit`, `blit_rect`, `blit_rect_scaled`, `free`.
  CHECKED: no `img::encode`, `img::save` or `img::resize` anywhere, so a program can read an image
  and cannot write one, and there is no pixel format conversion.
- **rand (6).** `seed`, `int_in`, `pick`, `float01`, `bool`, `shuffle_int`. CHECKED: no float range
  (`rand::float_in`), no byte fill, no `shuffle` for anything but integers, and no stated
  distribution beyond uniform.
- **time (13).** Clock, formatting and `time::parse_iso`; the date arithmetic lives in `calendar`.
  CHECKED: no duration type, no parse of anything but ISO 8601, and the monotonic clock is
  `os::monotonic_ms` rather than a `time::` function (that part of this row was wrong before).
- **concurrency (2).** `concurrent::spawn_int64(worker, n)` and `concurrent::join_int64(handle)`, and
  nothing else. CHECKED by the same method as the rows above: `grep -o "'\(concurrent\|thread\|atomic\|mutex\|chan\|channel\|sync\)::[a-z_0-9]+'" std/signatures.js`
  answers exactly those two names, and no `mutex`, `channel`, `atomic_*` or `sync::` name exists in
  `std/`, `compiler/stdruu/` or the three backend files (`compiler/stdruu/channel.ruu` is the ANDROID
  platform channel surface - notifications, camera, toasts - and not a concurrency channel). RUN, not
  read: a program that spawns a worker and joins it prints `join 42` on the interpreter, the js
  backend and native llvm, and the wasm build refuses at build time with "needs native threads". What
  a program therefore CANNOT express: shared state between workers (no mutex, no lock, no shared
  memory), message passing (no channel), a worker that takes or returns anything but an `int64`
  (general Send values are the next gate in docs/CONCURRENCY.md, not a shipped one), and a worker pool
  or any way to keep one alive across calls. `atomic { ... }` is a rollback transaction in one
  execution context, not a cross-thread primitive, which docs/CONCURRENCY.md says in as many words.
- **reflect (2).** `field_names`, `variant_name`. Thin by nature; note it and move on.

### Fine as they are

- **net (21)** and **os (9)**, both moved here on 12 December 2026 after being checked rather than
  remembered. `net` has one wait for the whole call and a pair of budgets (`net::http_get_timeouts`
  and friends) that says which phase ran out (`net::connect_timeout`, `net::read_timeout`), and
  STDLIB.md states per backend what https does: BearSSL with chain and hostname validation on native
  llvm, node's TLS client on the interpreter and js, no sockets at all on wasm. `os` has `cwd`,
  `home_dir`, `cpu_count` and `monotonic_ms` in all four registration places; a program calling all
  four runs on the interpreter, js and native llvm, and on wasm `cwd` answers `Err(os::no_cwd)` by
  name while the other three work. THE ONE RULE THAT BELONGS WITH BOTH: a wasm build's `sleep`
  returns at once, so elapsed time measured there is work time and nothing else - a timing number
  from wasm is a different quantity from the same number measured natively, and `os::monotonic_ms`
  being present does not change that.
- **math (41)** integers, decimals, money, the exact division and remainder family. CHECKED: count
  matches the registry and no gap found.
- **collections (51)**, plus `colls` (57 `pub fn`), `iter` (65) and `heap` (11) in Ruu. The map/set
  natives are O(1) and tested; the Ruu side has the algorithms a program writes by hand. (`iter` was
  listed as 35 before this pass; the module has 65.)
- **sql (24)**, **fs (24)** with `files` (10) on top, **path (9)**, **testing (11)**, **core (15)**.
  `fs` was listed as 19 and has 24, including `read_bytes`, `write_bytes`, `read_range`,
  `append_text`, `read_link`, `entry_kind`, `rename`, `size`, `temp_dir`, `temp_file` and
  `temp_cleanup`.
- **text (23)** is not a string-helper module: it is the font and shaping surface (`font_load`,
  `shape`, the `run_*` accessors, glyph rendering). It is as wide as a font engine needs to be.
- **zip (7 + archives)**, **rx (7)**, **sdl (7)** and the other vendored engines are closed rows
  above; they are listed there with the commit that closed them rather than here.

## How this file is kept

Every batch of library work ends by adding its closed row and updating the open list, so the
distance to "everything" is a list that shrinks rather than a feeling.

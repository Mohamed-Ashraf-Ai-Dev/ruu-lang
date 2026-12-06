# What is still thin

A running record of where the standard library does not yet carry a real program, module by
module, updated as gaps close. The rule for this file: every line is either **closed** with the
commit that closed it, or **open** with what a program cannot do today. A module that is fine gets
one line saying so, so the absence of a gap is as visible as the gap.

Last inventory: 360 functions across 21 `std/` modules, plus the bundled Ruu modules below.
Counts come from `reg.define(` in `std/*.js` and `pub fn` in `compiler/stdruu/*.ruu`.

## Closed since this work started

| What | Where | Commit |
|---|---|---|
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

| Unicode normalization: `nfc::nfd`, `nfc::nfc`, `nfc::is_nfc` in pure Ruu, tables generated from the UCD (ccc, recursive decompositions, composition pairs minus the exclusions), Hangul algorithmic; the four easy-to-skip cases pinned | `compiler/stdruu/nfc.ruu`, `compiler/backend/gen_nfc_tables.mjs`, `tests/stdruu/nfc_forms.ruu` | 3e69fcf |

| Case-insensitive compare and search: `casefold::eq_ignore_case`, `contains_ignore_case`, `find_ignore_case`, `fold` in pure Ruu on simple case folding generated from CaseFolding.txt; the host-dependent cases pinned, plus a full-range sweep of `to_lower`/`to_upper` that agrees on all four backends | `compiler/stdruu/casefold.ruu`, `compiler/backend/gen_casefold_tables.mjs`, `tests/stdruu/casefold_forms.ruu`, `tests/stdruu/case_sweep.ruu` | CASECOMMIT |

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
  pure-Ruu `binio` module, so a file format or a frame can be read and written. Still missing: no
  deflate/gzip (so no HTTP body decoding), no base32, no bit-level read/write cursor.
- **io (7).** `print`, `print_line`, `eprint`, `eprint_line`, `read_line`, `read_all`, `flush`.
  No binary read/write from a file descriptor, no buffered reader for a large file.
- **string (41).** No `split_whitespace`, no `trim_matches`, no character insert/remove.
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

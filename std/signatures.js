// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Type signatures for the standard library, in the shape the checker's STD table
// uses: name -> { params: [type], ret: type }.
//
// The types are built from compiler/types/types.js, the same representation the
// checker uses, so the compiler can merge this table straight into its own:
//
//   import { STD_TYPES } from '../../std/signatures.js';
//   const STD = { ...CRYPTO_STD, ...STD_TYPES };
//
// A few functions carry an optional `roles` array next to `params`: what each
// argument IS, not just its type. The std differential generator uses it to pick
// arguments that make sense (a path for fs:: functions rather than an arbitrary
// string), so those functions can be swept instead of excluded. The compiler reads
// only `params` and `ret`; `roles` is test metadata.
//
// 'any' means "the checker accepts any argument here and knows nothing about the
// result" (it maps to ty.ERR, which the checker treats as already-reported and
// therefore compatible with everything). It is used only where the function is
// genuinely polymorphic, such as core::clone or collections::get.
//
// Generic instance names use the checker's own format, `Base<arg,...>`, because
// that is how it names its monomorphized instances.

import * as ty from '../compiler/types/types.js';

const GENERIC_KIND = { Vec: 'struct', Result: 'enum' };
const NAMED_KIND = { JsonValue: 'enum' };

function splitArgs(src) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '<' || c === '(') depth++;
    else if (c === '>' || c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(src.slice(start, i)); start = i + 1; }
  }
  out.push(src.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

export function parseType(src) {
  const s = src.trim();
  if (s === 'any') return ty.ERR;
  // `&Vec<T>`: a read-only borrow, so the caller keeps the vector.
  if (s.startsWith('&mut ')) return ty.ref(true, parseType(s.slice(5)));
  if (s.startsWith('&')) return ty.ref(false, parseType(s.slice(1)));
  // A lone capital letter is a type variable, bound per call by the checker.
  if (/^[A-Z]$/.test(s)) return ty.named('tvar', s);
  if (s === '()') return ty.UNIT;
  if (s.startsWith('?')) return ty.opt(parseType(s.slice(1)));
  // `fn(T, U) -> R`: a function value, as the closure argument of map and filter takes.
  if (s.startsWith('fn(')) {
    let depth = 0, close = -1;
    for (let i = 2; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')' && --depth === 0) { close = i; break; }
    }
    const rest = s.slice(close + 1).trim();
    if (close < 0 || !rest.startsWith('->')) throw new Error(`bad function type '${s}'`);
    return ty.fnType(splitArgs(s.slice(3, close)).map(parseType), parseType(rest.slice(2)));
  }
  if (s.startsWith('(')) return ty.tuple(splitArgs(s.slice(1, -1)).map(parseType));
  const m = /^([A-Za-z_][A-Za-z0-9_]*)<(.*)>$/.exec(s);
  if (m) {
    const args = splitArgs(m[2]).map(parseType);
    const kind = GENERIC_KIND[m[1]] ?? 'struct';
    return ty.named(kind, `${m[1]}<${args.map(ty.show).join(',')}>`);
  }
  if (ty.PRIM_NAMES.has(s)) return ty.prim(s);
  return ty.named(NAMED_KIND[s] ?? 'struct', s);
}

// One entry per registered function. `arity` in std/registry.js must match the
// number of parameters here; tests/stdlib_registry.test.js enforces it.
export const SIGNATURES = {
  // ---- core ----
  'core::type_name': { params: ['any'], ret: 'string' },
  'core::clone': { params: ['any'], ret: 'any' },
  'core::equal': { params: ['any', 'any'], ret: 'bool' },
  'core::to_int': { params: ['any'], ret: 'Result<int64>' },
  'core::to_float': { params: ['any'], ret: 'Result<float64>' },
  'core::to_bool': { params: ['any'], ret: 'Result<bool>' },
  'core::ok': { params: ['any'], ret: 'any' },
  'core::err': { params: ['string', 'string'], ret: 'any' },
  'core::is_ok': { params: ['any'], ret: 'bool' },
  'core::is_err': { params: ['any'], ret: 'bool' },
  'core::unwrap_or': { params: ['any', 'any'], ret: 'any' },
  'core::error_code': { params: ['any'], ret: 'string' },
  'core::error_message': { params: ['any'], ret: 'string' },
  'core::is_none': { params: ['any'], ret: 'bool' },
  'core::or_else': { params: ['any', 'any'], ret: 'any' },

  // ---- collections ----
  'collections::len': { params: ['&Vec<T>'], ret: 'uint64' },
  'collections::is_empty': { params: ['&Vec<T>'], ret: 'bool' },
  'collections::get': { params: ['&Vec<T>', 'uint64'], ret: 'Result<T>' },
  'collections::slice': { params: ['&Vec<T>', 'uint64', 'uint64'], ret: 'Result<Vec<T>>' },
  'collections::map': { params: ['&Vec<T>', 'fn(T) -> U'], ret: 'Vec<U>' },
  'collections::filter': { params: ['&Vec<T>', 'fn(T) -> bool'], ret: 'Vec<T>' },
  'collections::concat': { params: ['Vec<T>', 'Vec<T>'], ret: 'Vec<T>' },
  'collections::reverse': { params: ['Vec<T>'], ret: 'Vec<T>' },
  'collections::contains_int': { params: ['&Vec<int64>', 'int64'], ret: 'bool' },
  'collections::contains_string': { params: ['&Vec<string>', 'string'], ret: 'bool' },
  'collections::index_of_int': { params: ['&Vec<int64>', 'int64'], ret: '?uint64' },
  'collections::index_of_string': { params: ['&Vec<string>', 'string'], ret: '?uint64' },
  'collections::sort_int': { params: ['Vec<int64>'], ret: 'Vec<int64>' },
  'collections::sort_string': { params: ['Vec<string>'], ret: 'Vec<string>' },
  'collections::sort_decimal': { params: ['Vec<decimal>'], ret: 'Vec<decimal>' },
  'collections::unique_int': { params: ['Vec<int64>'], ret: 'Vec<int64>' },
  'collections::unique_string': { params: ['Vec<string>'], ret: 'Vec<string>' },
  'collections::sum_int': { params: ['&Vec<int64>'], ret: 'Result<int64>' },
  'collections::min_int': { params: ['&Vec<int64>'], ret: '?int64' },
  'collections::max_int': { params: ['&Vec<int64>'], ret: '?int64' },
  'collections::count_int': { params: ['&Vec<int64>', 'int64'], ret: 'uint64' },
  'collections::map_new': { params: [], ret: 'Map' },
  'collections::map_len': { params: ['&Map'], ret: 'uint64' },
  'collections::map_set': { params: ['Map', 'string', 'int64'], ret: 'Map' },
  'collections::map_get': { params: ['&Map', 'string'], ret: '?int64' },
  'collections::map_has': { params: ['&Map', 'string'], ret: 'bool' },
  'collections::map_remove': { params: ['Map', 'string'], ret: 'Map' },
  'collections::map_keys': { params: ['&Map'], ret: 'Vec<string>' },
  'collections::map_values': { params: ['&Map'], ret: 'Vec<int64>' },
  'collections::map_pairs': { params: ['&Map'], ret: 'Vec<(string, int64)>' },
  'collections::map_merge': { params: ['Map', 'Map'], ret: 'Map' },
  'collections::smap_new': { params: [], ret: 'StrMap' },
  'collections::smap_len': { params: ['&StrMap'], ret: 'uint64' },
  'collections::smap_set': { params: ['StrMap', 'string', 'string'], ret: 'StrMap' },
  'collections::smap_get': { params: ['&StrMap', 'string'], ret: '?string' },
  'collections::smap_has': { params: ['&StrMap', 'string'], ret: 'bool' },
  'collections::smap_remove': { params: ['StrMap', 'string'], ret: 'StrMap' },
  'collections::smap_keys': { params: ['&StrMap'], ret: 'Vec<string>' },
  'collections::smap_values': { params: ['&StrMap'], ret: 'Vec<string>' },
  'collections::smap_pairs': { params: ['&StrMap'], ret: 'Vec<(string, string)>' },
  'collections::smap_merge': { params: ['StrMap', 'StrMap'], ret: 'StrMap' },
  'collections::set_new': { params: [], ret: 'StrSet' },
  'collections::set_len': { params: ['&StrSet'], ret: 'uint64' },
  'collections::set_add': { params: ['StrSet', 'string'], ret: 'StrSet' },
  'collections::set_has': { params: ['&StrSet', 'string'], ret: 'bool' },
  'collections::set_remove': { params: ['StrSet', 'string'], ret: 'StrSet' },
  'collections::set_items': { params: ['&StrSet'], ret: 'Vec<string>' },
  'collections::set_union': { params: ['StrSet', 'StrSet'], ret: 'StrSet' },
  'collections::set_intersect': { params: ['StrSet', 'StrSet'], ret: 'StrSet' },
  'collections::set_difference': { params: ['StrSet', 'StrSet'], ret: 'StrSet' },
  'collections::set_is_subset': { params: ['&StrSet', '&StrSet'], ret: 'bool' },

  // ---- math ----
  'math::abs_int': { params: ['int64'], ret: 'Result<int64>' },
  'math::abs_float': { params: ['float64'], ret: 'float64' },
  'math::abs_decimal': { params: ['decimal'], ret: 'decimal' },
  'math::sign_int': { params: ['int64'], ret: 'int64' },
  'math::sign_decimal': { params: ['decimal'], ret: 'int64' },
  'math::min_int': { params: ['int64', 'int64'], ret: 'int64' },
  'math::max_int': { params: ['int64', 'int64'], ret: 'int64' },
  'math::min_float': { params: ['float64', 'float64'], ret: 'float64' },
  'math::max_float': { params: ['float64', 'float64'], ret: 'float64' },
  'math::clamp_int': { params: ['int64', 'int64', 'int64'], ret: 'Result<int64>' },
  'math::min_decimal': { params: ['decimal', 'decimal'], ret: 'decimal' },
  'math::max_decimal': { params: ['decimal', 'decimal'], ret: 'decimal' },
  'math::pow_int': { params: ['int64', 'uint32'], ret: 'Result<int64>' },
  'math::pow_float': { params: ['float64', 'float64'], ret: 'float64' },
  'math::sqrt_float': { params: ['float64'], ret: 'float64' },
  'math::is_even': { params: ['int64'], ret: 'bool' },
  'math::is_odd': { params: ['int64'], ret: 'bool' },
  'math::gcd': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::lcm': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::div_floor': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::div_ceil': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::div_trunc': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::div_euclid': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::rem_trunc': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::rem_euclid': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'math::div_rem': { params: ['int64', 'int64'], ret: 'Result<(int64, int64)>' },
  'math::round_dec': { params: ['decimal', 'uint32', 'string'], ret: 'Result<decimal>' },
  'math::trunc_dec': { params: ['decimal'], ret: 'Result<decimal>' },
  'math::rounding_modes': { params: [], ret: 'Vec<string>' },
  'math::decimal_parse': { params: ['string'], ret: 'Result<decimal>' },
  'math::decimal_format': { params: ['decimal'], ret: 'string' },
  'math::decimal_scale': { params: ['decimal'], ret: 'uint32' },
  'math::decimal_compare': { params: ['decimal', 'decimal'], ret: 'int64' },
  'math::decimal_is_zero': { params: ['decimal'], ret: 'bool' },
  'math::decimal_is_negative': { params: ['decimal'], ret: 'bool' },
  'math::decimal_rescale': { params: ['decimal', 'uint32', 'string'], ret: 'Result<decimal>' },
  'math::decimal_add': { params: ['decimal', 'decimal'], ret: 'decimal' },
  'math::decimal_sub': { params: ['decimal', 'decimal'], ret: 'decimal' },
  'math::decimal_mul': { params: ['decimal', 'decimal'], ret: 'decimal' },
  'math::decimal_div': { params: ['decimal', 'decimal', 'uint32', 'string'], ret: 'Result<decimal>' },
  'math::decimal_abs_diff': { params: ['decimal', 'decimal'], ret: 'decimal' },

  // ---- string ----
  'string::split': { params: ['string', 'string'], ret: 'Vec<string>' },
  'string::join': { params: ['&Vec<string>', 'string'], ret: 'string' },
  'string::trim': { params: ['string'], ret: 'string' },
  'string::trim_matches': { params: ['string', 'string'], ret: 'string' },
  'string::split_whitespace': { params: ['string'], ret: 'Vec<string>' },
  'string::insert': { params: ['string', 'uint64', 'string'], ret: 'Result<string>' },
  'string::remove': { params: ['string', 'uint64', 'uint64'], ret: 'Result<string>' },
  'string::trim_start': { params: ['string'], ret: 'string' },
  'string::trim_end': { params: ['string'], ret: 'string' },
  'string::replace': { params: ['string', 'string', 'string'], ret: 'string' },
  'string::replace_all': { params: ['string', 'string', 'string'], ret: 'string' },
  'string::find': { params: ['string', 'string'], ret: '?uint64' },
  'string::rfind': { params: ['string', 'string'], ret: '?uint64' },
  'string::contains': { params: ['string', 'string'], ret: 'bool' },
  'string::starts_with': { params: ['string', 'string'], ret: 'bool' },
  'string::ends_with': { params: ['string', 'string'], ret: 'bool' },
  'string::count': { params: ['string', 'string'], ret: 'uint64' },
  'string::to_upper': { params: ['string'], ret: 'string' },
  'string::to_lower': { params: ['string'], ret: 'string' },
  'string::repeat': { params: ['string', 'uint32'], ret: 'string' },
  'string::slice': { params: ['string', 'uint64', 'uint64'], ret: 'Result<string>' },
  'string::char_len': { params: ['string'], ret: 'uint64' },
  // Non-cryptographic content hash: table keys and cheap comparison, never security, and the
  // algorithm may change between releases - the name says what it is for, not which function it is.
  'string::hash': { params: ['string', 'int64'], ret: 'int64' },
  'string::byte_len': { params: ['string'], ret: 'uint64' },
  'string::chars': { params: ['string'], ret: 'Vec<string>' },
  'string::reverse': { params: ['string'], ret: 'string' },
  'string::is_alphabetic': { params: ['string'], ret: 'bool' },
  'string::is_digit': { params: ['string'], ret: 'bool' },
  'string::is_ascii': { params: ['string'], ret: 'bool' },
  'string::is_valid_identifier': { params: ['string'], ret: 'bool' },
  'string::is_numeric_text': { params: ['string'], ret: 'bool' },
  'string::has_control_chars': { params: ['string'], ret: 'bool' },
  'string::max_len_ok': { params: ['string', 'int64'], ret: 'bool' },
  'string::is_alphanumeric': { params: ['string'], ret: 'bool' },
  'string::is_whitespace': { params: ['string'], ret: 'bool' },
  'string::is_uppercase': { params: ['string'], ret: 'bool' },
  'string::is_lowercase': { params: ['string'], ret: 'bool' },
  'string::is_punctuation': { params: ['string'], ret: 'bool' },
  'string::is_empty': { params: ['string'], ret: 'bool' },
  'string::pad_left': { params: ['string', 'uint64', 'string'], ret: 'string' },
  'string::pad_right': { params: ['string', 'uint64', 'string'], ret: 'string' },
  'string::parse_int': { params: ['string'], ret: 'Result<int64>' },
  'string::parse_float': { params: ['string'], ret: 'Result<float64>' },
  'string::format_int': { params: ['int64', 'uint64'], ret: 'string' },
  'string::compare': { params: ['string', 'string'], ret: 'int64' },
  'string::lines': { params: ['string'], ret: 'Vec<string>' },

  // ---- io ----
  'io::print': { params: ['string'], ret: '()' },
  'io::print_line': { params: ['string'], ret: '()' },
  'io::eprint': { params: ['string'], ret: '()' },
  'io::eprint_line': { params: ['string'], ret: '()' },
  'io::read_line': { params: [], ret: 'Result<string>' },
  'io::read_all': { params: [], ret: 'Result<string>' },
  'io::flush': { params: [], ret: '()' },

  // ---- reflect ----
  'reflect::variant_name': { params: ['any'], ret: 'string' },
  'reflect::field_names': { params: ['any'], ret: 'Vec<string>' },

  // ---- network (client only; denied unless --net-allow names the host) ----
  'net::http_get': { params: ['string'], ret: 'Result<string>' },
  'net::https_get': { params: ['string'], ret: 'Result<string>' },
  'net::http_post': { params: ['string', 'string'], ret: 'Result<string>' },
  'net::http_get_ms': { params: ['string', 'int64'], ret: 'Result<string>' },
  // The two-budget calls: the connect budget covers the connect and any TLS handshake, the read
  // budget the reply, and a call that runs out says which phase - net::connect_timeout or
  // net::read_timeout - so a program can retry a slow accept without waiting out a dead server.
  'net::http_get_timeouts': { params: ['string', 'int64', 'int64'], ret: 'Result<string>' },
  'net::https_get_timeouts': { params: ['string', 'int64', 'int64'], ret: 'Result<string>' },
  'net::http_post_timeouts': { params: ['string', 'string', 'int64', 'int64'], ret: 'Result<string>' },
  'net::http_post_ms': { params: ['string', 'string', 'int64'], ret: 'Result<string>' },
  // Internal to compiler/stdruu/http.ruu: the raw reply as bytes, with no judgement about the
  // status, the framing or the encoding. Not part of the public surface, so the registry count
  // and the docs leave it out; tests/stdlib_registry.test.js holds the internal set to this name.
  'net::_fetch_raw': { params: ['string', 'string', 'string', 'int64'], ret: 'Result<bytes>' },
  'net::https_get_ms': { params: ['string', 'int64'], ret: 'Result<string>' },
  'net::dns_resolve': { params: ['string'], ret: 'Result<string>' },
  'net::tcp_connect': { params: ['string', 'int64'], ret: 'Result<int64>' },
  'net::tcp_send': { params: ['int64', 'bytes'], ret: 'Result<int64>' },
  'net::tcp_recv': { params: ['int64', 'int64'], ret: 'Result<bytes>' },
  'net::tcp_close': { params: ['int64'], ret: 'int64' },
  'net::ws_connect': { params: ['string'], ret: 'Result<int64>' },
  'net::ws_send_text': { params: ['int64', 'string'], ret: 'Result<int64>' },
  'net::ws_send': { params: ['int64', 'bytes'], ret: 'Result<int64>' },
  'net::ws_recv': { params: ['int64'], ret: 'Result<bytes>' },
  'net::ws_recv_text': { params: ['int64'], ret: 'Result<string>' },
  'net::ws_close': { params: ['int64'], ret: 'int64' },

  // ---- sqlite database (vendored SQLite; llvm backend only: host and android) ----
  // Handles are int64 (> 0). Column types: 1 integer, 2 float, 3 text, 4 blob, 5 null.
  // step returns 1 (a row), 0 (done) or -<sqlite error code>. The bind/column functions
  // return the sqlite result code, 0 on success.
  'sql::open': { params: ['string'], ret: 'Result<int64>' },
  'sql::close': { params: ['int64'], ret: 'int64' },
  'sql::exec': { params: ['int64', 'string'], ret: 'Result<int64>' },
  'sql::prepare': { params: ['int64', 'string'], ret: 'Result<int64>' },
  'sql::bind_text': { params: ['int64', 'int64', 'string'], ret: 'int64' },
  'sql::bind_int': { params: ['int64', 'int64', 'int64'], ret: 'int64' },
  'sql::bind_float': { params: ['int64', 'int64', 'float64'], ret: 'int64' },
  'sql::bind_null': { params: ['int64', 'int64'], ret: 'int64' },
  'sql::bind_bytes': { params: ['int64', 'int64', 'bytes'], ret: 'int64' },
  'sql::step': { params: ['int64'], ret: 'int64' },
  'sql::reset': { params: ['int64'], ret: 'int64' },
  'sql::clear_bindings': { params: ['int64'], ret: 'int64' },
  'sql::column_count': { params: ['int64'], ret: 'int64' },
  'sql::column_name': { params: ['int64', 'int64'], ret: 'string' },
  'sql::column_type': { params: ['int64', 'int64'], ret: 'int64' },
  'sql::column_int': { params: ['int64', 'int64'], ret: 'int64' },
  'sql::column_float': { params: ['int64', 'int64'], ret: 'float64' },
  'sql::column_text': { params: ['int64', 'int64'], ret: 'string' },
  'sql::column_bytes': { params: ['int64', 'int64'], ret: 'bytes' },
  'sql::finalize': { params: ['int64'], ret: 'int64' },
  'sql::errmsg': { params: ['int64'], ret: 'string' },
  'sql::changes': { params: ['int64'], ret: 'Result<int64>' },
  'sql::last_insert_id': { params: ['int64'], ret: 'Result<int64>' },
  'sql::libversion': { params: [], ret: 'string' },

  // ---- zip: gzip, zlib and raw deflate (vendored miniz; host, wasm and android) ----
  // The mz:: names are the engine calls compiler/stdruu/zip.ruu is written on; a program calls
  // zip::gzip and friends, which default the level and turn the codes into Results. Level 0-10
  // (0 stores, 6 is the default, 9 the best). gunzip reads a gzip OR a zlib container, because
  // miniz sniffs the header: the HTTP Content-Encoding: gzip case and the zlib body PNG carries
  // both go through one call. Every decompression is capped at 256 MiB of output.
  'mz::gzip': { params: ['bytes', 'int64'], ret: 'Result<bytes>' },
  'mz::gunzip': { params: ['bytes'], ret: 'Result<bytes>' },
  'mz::zlib': { params: ['bytes', 'int64'], ret: 'Result<bytes>' },
  'mz::deflate': { params: ['bytes', 'int64'], ret: 'Result<bytes>' },
  'mz::inflate': { params: ['bytes'], ret: 'Result<bytes>' },
  // The two checksums are plain int64s: a checksum is a number, not a Result - no input makes it
  // fail, and an empty buffer has one too (0 for crc32, 1 for adler32).
  'mz::crc32': { params: ['bytes'], ret: 'int64' },
  'mz::adler32': { params: ['bytes'], ret: 'int64' },
  // A zip archive: a reader handle over an archive held as bytes, and a writer that builds one.
  // Handles are int64 (> 0). read answers Err(zip::too_large) when the entry's DECLARED size is
  // over the ceiling, before anything is decompressed.
  'mz::open': { params: ['bytes'], ret: 'Result<int64>' },
  'mz::count': { params: ['int64'], ret: 'int64' },
  'mz::name': { params: ['int64', 'int64'], ret: 'string' },
  'mz::size': { params: ['int64', 'int64'], ret: 'int64' },
  'mz::find': { params: ['int64', 'string'], ret: 'int64' },
  'mz::read': { params: ['int64', 'int64'], ret: 'Result<bytes>' },
  'mz::close': { params: ['int64'], ret: 'int64' },
  'mz::create': { params: [], ret: 'Result<int64>' },
  'mz::add': { params: ['int64', 'string', 'bytes'], ret: 'Result<int64>' },
  'mz::finish': { params: ['int64'], ret: 'Result<bytes>' },
  'mz::abort': { params: ['int64'], ret: 'int64' },

  // ---- sdl: window and video (vendored SDL3; host only) ----
  // The sdl:: names are the engine calls compiler/stdruu/sdl.ruu is written on. A program calls
  // sdl::init and friends, which turn the codes into Results. The column for this one is the host:
  // there is no Android or wasm configuration in the vendor, so those targets are refused with a
  // sentence rather than served a half-built archive.
  'sdl3::init': { params: [], ret: 'int64' },
  'sdl3::quit': { params: [], ret: 'int64' },
  'sdl3::driver_count': { params: [], ret: 'int64' },
  'sdl3::driver_name': { params: ['int64'], ret: 'string' },
  'sdl3::current': { params: [], ret: 'string' },
  'sdl3::version': { params: [], ret: 'string' },
  'sdl3::error': { params: [], ret: 'string' },

  // ---- regex: PCRE2, 8-bit code units, UTF subjects (host, wasm and android) ----
  // The engine under compiler/stdruu/regex.ruu. A compiled pattern is a handle; a match stores its
  // spans on the handle and the accessors read them. opts is a bitmask: 1 case-insensitive,
  // 2 multiline, 4 dot matches newline, 8 extended. Spans are BYTE offsets into the subject.
  // \w, \d and \b are ASCII (PCRE2_UCP is off on purpose, so the js backend's RegExp agrees);
  // \p{...} is how a program asks for a Unicode class.
  'rx::compile': { params: ['string', 'int64'], ret: 'Result<int64>' },
  'rx::match': { params: ['int64', 'string', 'int64'], ret: 'Result<int64>' },
  'rx::groups': { params: ['int64'], ret: 'int64' },
  'rx::start': { params: ['int64', 'int64'], ret: 'int64' },
  'rx::end': { params: ['int64', 'int64'], ret: 'int64' },
  'rx::name_index': { params: ['int64', 'string'], ret: 'int64' },
  'rx::free': { params: ['int64'], ret: 'int64' },

  // ---- image decode (vendored stb_image; PNG + JPEG; llvm backend only) ----
  'img::decode': { params: ['bytes'], ret: 'int64' },
  'img::width': { params: ['int64'], ret: 'int64' },
  'img::height': { params: ['int64'], ret: 'int64' },
  'img::px': { params: ['int64', 'int64', 'int64'], ret: 'int64' },
  'img::blit': { params: ['int64', 'int64', 'int64', 'int64', 'int64'], ret: 'int64' },
  'img::blit_rect': { params: ['&Vec<uint32>', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64'], ret: 'int64' },
  'img::blit_rect_scaled': { params: ['&Vec<uint32>', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64', 'int64'], ret: 'int64' },
  'img::free': { params: ['int64'], ret: 'int64' },
  'text::font_load': { params: ['bytes'], ret: 'int64' },
  'text::font_free': { params: ['int64'], ret: 'int64' },
  'text::font_glyphs': { params: ['int64'], ret: 'int64' },
  'text::font_ascent': { params: ['int64', 'int64'], ret: 'int64' },
  'text::font_descent': { params: ['int64', 'int64'], ret: 'int64' },
  'text::font_height': { params: ['int64', 'int64'], ret: 'int64' },
  'text::shape': { params: ['int64', 'int64', 'string'], ret: 'int64' },
  'text::run_free': { params: ['int64'], ret: 'int64' },
  'text::run_len': { params: ['int64'], ret: 'int64' },
  'text::run_width': { params: ['int64'], ret: 'int64' },
  'text::run_rtl': { params: ['int64'], ret: 'int64' },
  'text::run_gid': { params: ['int64', 'int64'], ret: 'int64' },
  'text::run_xadv': { params: ['int64', 'int64'], ret: 'int64' },
  'text::run_xoff': { params: ['int64', 'int64'], ret: 'int64' },
  'text::run_yoff': { params: ['int64', 'int64'], ret: 'int64' },
  'text::run_cluster': { params: ['int64', 'int64'], ret: 'int64' },
  'text::glyph_render': { params: ['int64', 'int64'], ret: 'int64' },
  'text::bm_w': { params: ['int64'], ret: 'int64' },
  'text::bm_h': { params: ['int64'], ret: 'int64' },
  'text::bm_left': { params: ['int64'], ret: 'int64' },
  'text::bm_top': { params: ['int64'], ret: 'int64' },
  'text::bm_px': { params: ['int64', 'int64', 'int64'], ret: 'int64' },
  'text::bm_free': { params: ['int64'], ret: 'int64' },

  // ---- filesystem ----
  'fs::read_text': { params: ['string'], ret: 'Result<string>', roles: ['path'] },
  'fs::read_bytes': { params: ['string'], ret: 'Result<bytes>', roles: ['path'] },
  'fs::read_range': { params: ['string', 'int64', 'int64'], ret: 'Result<bytes>' },
  'fs::write_text': { params: ['string', 'string'], ret: 'Result<()>', roles: ['path', 'text'] },
  'fs::write_bytes': { params: ['string', 'bytes'], ret: 'Result<()>', roles: ['path', 'bytes'] },
  'fs::append_text': { params: ['string', 'string'], ret: 'Result<()>', roles: ['path', 'text'] },
  'fs::exists': { params: ['string'], ret: 'bool', roles: ['path'] },
  'fs::is_file': { params: ['string'], ret: 'bool', roles: ['path'] },
  'fs::is_dir': { params: ['string'], ret: 'bool', roles: ['path'] },
  'fs::size': { params: ['string'], ret: 'Result<uint64>', roles: ['path'] },
  'fs::list_dir': { params: ['string'], ret: 'Result<Vec<string>>', roles: ['path'] },
  'fs::entry_kind': { params: ['string'], ret: 'Result<string>', roles: ['path'] },
  'fs::read_link': { params: ['string'], ret: 'Result<string>', roles: ['path'] },
  'fs::temp_dir': { params: [], ret: 'Result<string>' },
  'fs::temp_file': { params: ['string'], ret: 'Result<string>' },
  'fs::temp_cleanup': { params: [], ret: 'Result<int64>' },
  'fs::create_dir': { params: ['string'], ret: 'Result<()>', roles: ['path'] },
  'fs::create_dir_all': { params: ['string'], ret: 'Result<()>', roles: ['path'] },
  'fs::remove_file': { params: ['string'], ret: 'Result<()>', roles: ['path'] },
  'fs::remove_dir': { params: ['string'], ret: 'Result<()>', roles: ['path'] },
  'fs::rename': { params: ['string', 'string'], ret: 'Result<()>', roles: ['path', 'path'] },
  'fs::join': { params: ['string', 'string'], ret: 'string', roles: ['path', 'path'] },
  'fs::basename': { params: ['string'], ret: 'string', roles: ['path'] },
  'fs::dirname': { params: ['string'], ret: 'string', roles: ['path'] },

  // ---- wasm: framebuffer and persistent state for native rendering ----
  'wasm::fb_init': { params: ['int32', 'int32'], ret: '()' },
  'wasm::fb_width': { params: [], ret: 'int32' },
  'wasm::fb_height': { params: [], ret: 'int32' },
  'wasm::fb_ptr': { params: [], ret: 'int32' },
  'wasm::fb_set': { params: ['int32', 'int32', 'uint32'], ret: '()' },
  'wasm::fb_get': { params: ['int32', 'int32'], ret: 'uint32' },
  'wasm::fb_fill': { params: ['uint32'], ret: '()' },
  'wasm::fb_rect': { params: ['int32', 'int32', 'int32', 'int32', 'uint32'], ret: '()' },
  'wasm::fb_blend': { params: ['int32', 'int32', 'uint32'], ret: '()' },
  'wasm::fb_hash': { params: [], ret: 'int64' },
  'wasm::state_i': { params: ['int32'], ret: 'int64' },
  'wasm::state_set_i': { params: ['int32', 'int64'], ret: '()' },
  'wasm::state_f': { params: ['int32'], ret: 'float64' },
  'wasm::state_set_f': { params: ['int32', 'float64'], ret: '()' },
  'wasm::arr_new': { params: ['int32'], ret: 'int32' },
  'wasm::arr_len': { params: ['int32'], ret: 'int32' },
  'wasm::arr_get': { params: ['int32', 'int32'], ret: 'int64' },
  'wasm::arr_set': { params: ['int32', 'int32', 'int64'], ret: '()' },

  // ---- time ----
  'os::args': { params: [], ret: 'Vec<string>' },
  'process::run': { params: ['&Vec<string>'], ret: 'Result<int64>' },
  'process::spawn': { params: ['&Vec<string>'], ret: 'Result<int64>' },
  // The capture behind the proc module's run_output: the packed reply (length, code, both stream
  // lengths, both streams). Internal, so it is out of the public count and the doc's tally.
  'process::_run_capture': { params: ['&Vec<string>', 'int64'], ret: 'Result<bytes>' },
  'ffi::open': { params: ['string'], ret: 'Result<int64>' },
  'ffi::sym': { params: ['int64', 'string'], ret: 'Result<int64>' },
  'ffi::close': { params: ['int64'], ret: 'Result<()>' },
  'ffi::call_i64': { params: ['int64', '&Vec<int64>'], ret: 'Result<int64>' },
  'ffi::call_f64': { params: ['int64', '&Vec<float64>'], ret: 'Result<float64>' },
  'os::env': { params: ['string'], ret: '?string' },
  'os::exit': { params: ['uint8'], ret: '()' },
  'os::sleep': { params: ['int64'], ret: '()' },
  'os::platform': { params: [], ret: 'string' },
  'os::cwd': { params: [], ret: 'Result<string>' },
  'os::home_dir': { params: [], ret: '?string' },
  'os::cpu_count': { params: [], ret: 'int64' },
  'os::monotonic_ms': { params: [], ret: 'int64' },
  'time::now_millis': { params: [], ret: 'int64' },
  'time::now_unix': { params: [], ret: 'int64' },
  'time::format_iso': { params: ['int64'], ret: 'string' },
  'time::parse_iso': { params: ['string'], ret: 'Result<int64>' },
  'time::format_date': { params: ['int64'], ret: 'string' },
  'time::format_time': { params: ['int64'], ret: 'string' },
  'time::format_month_name': { params: ['int64'], ret: 'string' },
  'time::weekday': { params: ['int64'], ret: 'string' },
  'time::diff_millis': { params: ['int64', 'int64'], ret: 'int64' },
  'time::add_millis': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'time::days_between': { params: ['int64', 'int64'], ret: 'int64' },
  'time::is_leap_year': { params: ['uint32'], ret: 'bool' },
  'time::days_in_month': { params: ['uint32', 'uint32'], ret: 'Result<uint32>' },

  // ---- json ----
  'json::parse': { params: ['string'], ret: 'Result<JsonValue>' },
  'json::stringify': { params: ['JsonValue'], ret: 'Result<string>' },
  'json::stringify_pretty': { params: ['JsonValue', 'uint32'], ret: 'Result<string>' },
  'json::kind': { params: ['&JsonValue'], ret: 'string' },
  'json::null': { params: [], ret: 'JsonValue' },
  'json::bool': { params: ['bool'], ret: 'JsonValue' },
  'json::int': { params: ['int64'], ret: 'JsonValue' },
  'json::float': { params: ['float64'], ret: 'JsonValue' },
  'json::decimal': { params: ['decimal'], ret: 'JsonValue' },
  'json::as_decimal': { params: ['&JsonValue'], ret: 'Result<decimal>' },
  'json::str': { params: ['string'], ret: 'JsonValue' },
  'json::arr': { params: ['Vec<JsonValue>'], ret: 'JsonValue' },
  'json::obj': { params: ['Vec<string>', 'Vec<JsonValue>'], ret: 'JsonValue' },
  'json::as_int': { params: ['&JsonValue'], ret: 'Result<int64>' },
  'json::as_float': { params: ['&JsonValue'], ret: 'Result<float64>' },
  'json::as_string': { params: ['&JsonValue'], ret: 'Result<string>' },
  'json::as_bool': { params: ['&JsonValue'], ret: 'Result<bool>' },
  'json::array_len': { params: ['&JsonValue'], ret: 'Result<uint64>' },
  'json::object_len': { params: ['&JsonValue'], ret: 'Result<uint64>' },
  'json::object_keys': { params: ['&JsonValue'], ret: 'Result<Vec<string>>' },
  'json::get': { params: ['&JsonValue', 'string'], ret: '?JsonValue' },
  'json::at': { params: ['&JsonValue', 'uint64'], ret: '?JsonValue' },
  'json::is_null': { params: ['&JsonValue'], ret: 'bool' },

  // ---- binary ----
  'binary::len': { params: ['bytes'], ret: 'uint64' },
  'binary::u8': { params: ['uint8'], ret: 'bytes' },
  'binary::get': { params: ['bytes', 'uint64'], ret: 'Result<uint8>' },
  'binary::slice': { params: ['bytes', 'uint64', 'uint64'], ret: 'Result<bytes>' },
  'binary::concat': { params: ['bytes', 'bytes'], ret: 'bytes' },
  'binary::repeat': { params: ['bytes', 'uint32'], ret: 'bytes' },
  'binary::zero': { params: ['uint64'], ret: 'bytes' },
  'binary::copy': { params: ['bytes'], ret: 'bytes' },
  'binary::from_utf8': { params: ['string'], ret: 'bytes' },
  'binary::to_utf8': { params: ['bytes'], ret: 'Result<string>' },
  'binary::hex_encode': { params: ['bytes'], ret: 'string' },
  'binary::hex_decode': { params: ['string'], ret: 'Result<bytes>' },
  'binary::base64_encode': { params: ['bytes'], ret: 'string' },
  'binary::base64_decode': { params: ['string'], ret: 'Result<bytes>' },
  'binary::xor': { params: ['bytes', 'bytes'], ret: 'Result<bytes>' },
  'binary::compare': { params: ['bytes', 'bytes'], ret: 'int64' },
  'binary::equal_ct': { params: ['bytes', 'bytes'], ret: 'bool' },
  'binary::u32_be': { params: ['uint32'], ret: 'bytes' },
  'binary::u32_from_be': { params: ['bytes'], ret: 'Result<uint32>' },
  'binary::u64_be': { params: ['uint64'], ret: 'bytes' },
  'binary::u64_from_be': { params: ['bytes'], ret: 'Result<uint64>' },

  // ---- testing ----
  'testing::eq_int': { params: ['int64', 'int64', 'string'], ret: 'Result<()>' },
  'testing::eq_string': { params: ['string', 'string', 'string'], ret: 'Result<()>' },
  'testing::eq_bool': { params: ['bool', 'bool', 'string'], ret: 'Result<()>' },
  'testing::eq_bytes': { params: ['bytes', 'bytes', 'string'], ret: 'Result<()>' },
  'testing::eq_decimal': { params: ['decimal', 'decimal', 'string'], ret: 'Result<()>' },
  'testing::eq': { params: ['any', 'any', 'string'], ret: 'Result<()>' },
  'testing::check': { params: ['bool', 'string'], ret: 'Result<()>' },
  'testing::fail': { params: ['string'], ret: 'Result<()>' },
  'testing::describe': { params: ['any'], ret: 'string' },
  'testing::passed': { params: ['any'], ret: 'bool' },
  'testing::require': { params: ['any', 'string'], ret: '()' },

  // ---- float (the IEEE-754 side of the number library; every function is total) ----
  'float::pi': { params: [], ret: 'float64' },
  'float::e': { params: [], ret: 'float64' },
  'float::epsilon': { params: [], ret: 'float64' },
  'float::max_value': { params: [], ret: 'float64' },
  'float::min_positive': { params: [], ret: 'float64' },
  'float::infinity': { params: [], ret: 'float64' },
  'float::nan': { params: [], ret: 'float64' },
  'float::is_nan': { params: ['float64'], ret: 'bool' },
  'float::is_finite': { params: ['float64'], ret: 'bool' },
  'float::is_infinite': { params: ['float64'], ret: 'bool' },
  'float::sign': { params: ['float64'], ret: 'float64' },
  'float::abs': { params: ['float64'], ret: 'float64' },
  'float::floor': { params: ['float64'], ret: 'float64' },
  'float::ceil': { params: ['float64'], ret: 'float64' },
  'float::trunc': { params: ['float64'], ret: 'float64' },
  'float::round': { params: ['float64'], ret: 'float64' },
  'float::round_half_even': { params: ['float64'], ret: 'float64' },
  'float::fract': { params: ['float64'], ret: 'float64' },
  'float::sqrt': { params: ['float64'], ret: 'float64' },
  'float::lerp': { params: ['float64', 'float64', 'float64'], ret: 'float64' },
  'float::clamp': { params: ['float64', 'float64', 'float64'], ret: 'float64' },

  // ---- path (lexical paths in the forward-slash form) ----
  'path::separator': { params: [], ret: 'string' },
  'path::is_absolute': { params: ['string'], ret: 'bool' },
  'path::normalize': { params: ['string'], ret: 'string' },
  'path::file_name': { params: ['string'], ret: 'string' },
  'path::extension': { params: ['string'], ret: 'string' },
  'path::stem': { params: ['string'], ret: 'string' },
  'path::parent': { params: ['string'], ret: 'string' },
  'path::with_extension': { params: ['string', 'string'], ret: 'string' },
  'path::components': { params: ['string'], ret: 'Vec<string>' },

  // ---- rand (seedable, not cryptographic) ----
  'rand::seed': { params: ['int64'], ret: '()' },
  'rand::int_in': { params: ['int64', 'int64'], ret: 'Result<int64>' },
  'rand::pick': { params: ['int64'], ret: 'Result<int64>' },
  'rand::float01': { params: [], ret: 'float64' },
  'rand::bool': { params: [], ret: 'bool' },
  'rand::shuffle_int': { params: ['Vec<int64>'], ret: 'Vec<int64>' },
};

export const STD_TYPES = Object.fromEntries(
  Object.entries(SIGNATURES).map(([name, sig]) => [name, {
    params: sig.params.map(parseType),
    ret: parseType(sig.ret),
  }]),
);

// Generic instances the signatures mention have to exist in the checker before
// a program can use their methods. Call this once after the checker has built
// its own generic tables (see the hook in the report); it is best effort and
// does nothing when the checker does not expose those tables.
export function ensureStdTypes(checker) {
  const wanted = new Map();
  const note = (t) => {
    if (!t || typeof t !== 'object') return;
    if (t.k === 'named' && t.name.includes('<') && !/<([A-Z])>|,[A-Z]>/.test(t.name)) {
      const base = t.name.slice(0, t.name.indexOf('<'));
      const inner = t.name.slice(t.name.indexOf('<') + 1, -1);
      if (!wanted.has(base)) wanted.set(base, new Set());
      wanted.get(base).add(inner);
    }
    if (t.k === 'ref') note(t.inner);
    if (t.k === 'opt') note(t.inner);
    if (t.k === 'array') note(t.elem);
    if (t.k === 'tuple') t.elems.forEach(note);
  };
  for (const sig of Object.values(STD_TYPES)) {
    sig.params.forEach(note);
    note(sig.ret);
  }
  for (const [base, inner] of wanted) {
    const g = checker.genericTypes && checker.genericTypes.get(base);
    if (!g || typeof checker.instantiateType !== 'function') continue;
    for (const argsSrc of inner) {
      const args = splitArgs(argsSrc).map(parseType);
      try { checker.instantiateType(g, args, { line: 0, col: 0 }); } catch { /* the checker reports its own errors */ }
    }
  }
}

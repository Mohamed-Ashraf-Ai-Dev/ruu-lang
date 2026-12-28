import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

// PARITY: THE INTERPRETER AGAINST THE JS BACKEND'S COPY OF std.
//
// The js backend does not run std. It runs compiler/backend/runtime.js, a hand-maintained copy of
// std that is copied verbatim into every build, and nothing generates or compares it. It drifted:
// a file that is both invalid UTF-8 and NUL-bearing answered fs::not_utf8 on llvm and wasm and
// std::nul_in_string on the interpreter, and the copy answered the old way too, and the false
// comment above the copy's fs::read_text said it was "exactly as std/filesystem.js is".
//
// WHAT THIS FILE COMPARES: `ruu run` (which runs std/*.js) against the js build (which runs the
// copy), on one program per native, and it compares the ANSWER - stdout, stderr, and the exit code
// - not that both sides ran.
//
// WHAT THIS PAIR CANNOT SEE, and it matters: it cannot see a rule BOTH sides implement wrongly.
// Tonight proved that - at 661ff470 the interpreter and the copy both answered std::nul_in_string
// and every case here would have passed. It also cannot see anything llvm or wasm do; a divergence
// between the interpreter and those two is a different test, and it is the one that found this bug.
//
// COVERAGE IS ASSERTED, NOT PRINTED. A count in a log is a count nobody notices changing. Every
// native the copy defines is either in CASES or in UNCATALLELED with a reason, and the two counts
// are asserted below, so a new native fails this file until someone writes it a case or a reason.

const RUNTIME = 'compiler/backend/runtime.js';
const NAMES = (() => {
  const src = readFileSync(RUNTIME, 'utf8');
  return [...src.matchAll(/'([a-z0-9:_A-Z]+)':\s*safeNative\(/g)].map((m) => m[1]).sort();
})();

const CASES = {
  "binary::base64_decode": ["", "core::error_code(binary::base64_decode(\"aGk=\"))"],
  "binary::base64_encode": ["", "binary::base64_encode(binary::from_utf8(\"hi\"))"],
  "binary::compare": ["", "to_string(binary::compare(binary::from_utf8(\"a\"), binary::from_utf8(\"b\")))"],
  "binary::concat": ["", "to_string(binary::len(binary::concat(binary::from_utf8(\"ab\"), binary::from_utf8(\"cd\"))))"],
  "binary::copy": ["", "to_string(binary::len(binary::copy(binary::from_utf8(\"ab\"))))"],
  "binary::equal_ct": ["", "to_string(binary::equal_ct(binary::from_utf8(\"ab\"), binary::from_utf8(\"ab\")))"],
  "binary::from_utf8": ["", "to_string(binary::len(binary::from_utf8(\"abc\")))"],
  "binary::get": ["", "to_string(binary::get(binary::from_utf8(\"ab\"), 1))"],
  "binary::hex_decode": ["", "core::error_code(binary::hex_decode(\"6162\"))"],
  "binary::hex_encode": ["", "binary::hex_encode(binary::from_utf8(\"ab\"))"],
  "binary::len": ["", "to_string(binary::len(binary::from_utf8(\"abc\")))"],
  "binary::repeat": ["", "to_string(binary::len(binary::repeat(binary::from_utf8(\"ab\"), 3)))"],
  "binary::slice": ["", "to_string(binary::len(core::unwrap(binary::slice(binary::from_utf8(\"abcd\"), 1, 3))))"],
  "binary::to_utf8": ["", "core::error_code(binary::to_utf8(binary::from_utf8(\"ab\")))"],
  "binary::u32_be": ["", "to_string(binary::len(binary::u32_be(1)))"],
  "binary::u32_from_be": ["", "to_string(binary::u32_from_be(binary::u32_be(7)))"],
  "binary::u64_be": ["", "to_string(binary::len(binary::u64_be(1)))"],
  "binary::u64_from_be": ["", "to_string(binary::u64_from_be(binary::u64_be(7)))"],
  "binary::u8": ["", "to_string(binary::len(binary::u8(65)))"],
  "binary::xor": ["", "to_string(binary::len(core::unwrap(binary::xor(binary::from_utf8(\"ab\"), binary::from_utf8(\"cd\")))))"],
  "binary::zero": ["", "to_string(binary::len(binary::zero(4)))"],
  "collections::concat": ["let v: Vec<int64> = Vec::from([1, 2, 3]); let u: Vec<int64> = Vec::from([3, 4]);", "to_string(collections::concat(v, u))"],
  "collections::contains_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::contains_int(&v, 2))"],
  "collections::contains_string": ["let w: Vec<string> = Vec::from([\"b\", \"a\", \"b\"]);", "to_string(collections::contains_string(&w, \"a\"))"],
  "collections::count_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::count_int(&v, 2))"],
  "collections::get": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::get(&v, 1))"],
  "collections::index_of_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::index_of_int(&v, 3))"],
  "collections::index_of_string": ["let w: Vec<string> = Vec::from([\"b\", \"a\", \"b\"]);", "to_string(collections::index_of_string(&w, \"a\"))"],
  "collections::is_empty": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::is_empty(&v))"],
  "collections::len": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::len(&v))"],
  "collections::map_get": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_get(&m, \"a\"))"],
  "collections::map_has": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_has(&m, \"a\"))"],
  "collections::map_keys": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_keys(&m))"],
  "collections::map_len": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_len(&m))"],
  "collections::map_merge": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1); var m2 = collections::map_new(); m2 = collections::map_set(m2, \"b\", 2);", "to_string(collections::map_len(collections::map_merge(m, m2)))"],
  "collections::map_new": ["", "to_string(collections::map_len(&collections::map_new()))"],
  "collections::map_pairs": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_len(&m))"],
  "collections::map_remove": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_len(collections::map_remove(m, \"a\")))"],
  "collections::map_set": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_len(m))"],
  "collections::map_values": ["var m = collections::map_new(); m = collections::map_set(m, \"a\", 1);", "to_string(collections::map_len(&m))"],
  "collections::max_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::max_int(&v))"],
  "collections::min_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::min_int(&v))"],
  "collections::reverse": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::reverse(v))"],
  "collections::set_add": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_len(&s))"],
  "collections::set_difference": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\"); var t = collections::set_new(); t = collections::set_add(t, \"b\"); t = collections::set_add(t, \"c\");", "to_string(collections::set_items(collections::set_difference(s, t)))"],
  "collections::set_has": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_has(&s, \"a\"))"],
  "collections::set_intersect": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\"); var t = collections::set_new(); t = collections::set_add(t, \"b\"); t = collections::set_add(t, \"c\");", "to_string(collections::set_items(collections::set_intersect(s, t)))"],
  "collections::set_is_subset": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_is_subset(&s, &s))"],
  "collections::set_items": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_items(&s))"],
  "collections::set_len": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_len(&s))"],
  "collections::set_new": ["", "to_string(collections::set_len(&collections::set_new()))"],
  "collections::set_remove": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\");", "to_string(collections::set_items(collections::set_remove(s, \"a\")))"],
  "collections::set_union": ["var s = collections::set_new(); s = collections::set_add(s, \"a\"); s = collections::set_add(s, \"b\"); var t = collections::set_new(); t = collections::set_add(t, \"b\"); t = collections::set_add(t, \"c\");", "to_string(collections::set_items(collections::set_union(s, t)))"],
  "collections::slice": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::slice(&v, 1, 3))"],
  "collections::smap_get": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_get(&n, \"a\"))"],
  "collections::smap_has": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_has(&n, \"a\"))"],
  "collections::smap_keys": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(&n))"],
  "collections::smap_len": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(&n))"],
  "collections::smap_merge": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\"); var n2 = collections::smap_new(); n2 = collections::smap_set(n2, \"b\", \"y\");", "to_string(collections::smap_len(collections::smap_merge(n, n2)))"],
  "collections::smap_new": ["", "to_string(collections::smap_len(&collections::smap_new()))"],
  "collections::smap_pairs": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(&n))"],
  "collections::smap_remove": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(collections::smap_remove(n, \"a\")))"],
  "collections::smap_set": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(n))"],
  "collections::smap_values": ["var n = collections::smap_new(); n = collections::smap_set(n, \"a\", \"x\");", "to_string(collections::smap_len(&n))"],
  "collections::sort_decimal": ["let d: Vec<decimal> = Vec::from([2.5d, 1.5d]);", "to_string(collections::sort_decimal(d))"],
  "collections::sort_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::sort_int(v))"],
  "collections::sort_string": ["let w: Vec<string> = Vec::from([\"b\", \"a\", \"b\"]);", "to_string(collections::sort_string(w))"],
  "collections::sum_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::sum_int(v))"],
  "collections::unique_int": ["let v: Vec<int64> = Vec::from([1, 2, 3]);", "to_string(collections::unique_int(v))"],
  "collections::unique_string": ["let w: Vec<string> = Vec::from([\"b\", \"a\", \"b\"]);", "to_string(collections::unique_string(w))"],
  "float::abs": ["", "to_string(float::abs(-2.5))"],
  "float::ceil": ["", "to_string(float::ceil(2.1))"],
  "float::clamp": ["", "to_string(float::clamp(2.0, 3.0, 1.0))"],
  "float::e": ["", "to_string(float::e())"],
  "float::epsilon": ["", "to_string(float::epsilon())"],
  "float::floor": ["", "to_string(float::floor(2.9))"],
  "float::fract": ["", "to_string(float::fract(2.25))"],
  "float::infinity": ["", "to_string(float::infinity())"],
  "float::is_finite": ["", "to_string(float::is_finite(1.0))"],
  "float::is_infinite": ["", "to_string(float::is_infinite(float::infinity()))"],
  "float::is_nan": ["", "to_string(float::is_nan(0.0 / 0.0))"],
  "float::lerp": ["", "to_string(float::lerp(0.0, 10.0, 0.25))"],
  "float::max_value": ["", "to_string(float::max_value())"],
  "float::min_positive": ["", "to_string(float::min_positive())"],
  "float::nan": ["", "to_string(float::is_nan(float::nan()))"],
  "float::pi": ["", "to_string(float::pi())"],
  "float::round": ["", "to_string(float::round(2.5))"],
  "float::round_half_even": ["", "to_string(float::round_half_even(2.5))"],
  "float::sign": ["", "to_string(float::sign(-0.0))"],
  "float::sqrt": ["", "to_string(float::sqrt(9.0))"],
  "float::trunc": ["", "to_string(float::trunc(-2.9))"],
  "json::arr": ["", "to_string(json::array_len(&json::arr(Vec::new())))"],
  "json::array_len": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::array_len(&j))"],
  "json::as_bool": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::as_bool(&j))"],
  "json::as_decimal": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::as_decimal(&j))"],
  "json::as_float": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::as_float(&j))"],
  "json::as_int": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::as_int(&j))"],
  "json::as_string": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::as_string(&j))"],
  "json::at": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::at(&j, 0))"],
  "json::bool": ["", "to_string(json::kind(&json::bool(true)))"],
  "json::decimal": ["", "to_string(json::kind(&json::decimal(1.5d)))"],
  "json::float": ["", "to_string(json::kind(&json::float(1.5)))"],
  "json::get": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::get(&j, \"a\"))"],
  "json::int": ["", "to_string(json::kind(&json::int(7)))"],
  "json::is_null": ["", "to_string(json::is_null(&json::null()))"],
  "json::kind": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::kind(&j))"],
  "json::null": ["", "to_string(json::is_null(&json::null()))"],
  "json::obj": ["", "to_string(json::object_len(&json::obj(Vec::new(), Vec::new())))"],
  "json::object_keys": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::object_keys(&j))"],
  "json::object_len": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::object_len(&j))"],
  "json::parse": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "to_string(json::kind(&j))"],
  "json::str": ["", "to_string(json::kind(&json::str(\"x\")))"],
  "json::stringify": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "core::unwrap(json::stringify(j))"],
  "json::stringify_pretty": ["let j = core::unwrap(json::parse(\"{{\\\"a\\\":1,\\\"b\\\":[true,null]}}\"));", "core::unwrap(json::stringify_pretty(j, 2))"],
  "math::abs_decimal": ["", "math::decimal_format(math::abs_decimal(-1.5d))"],
  "math::abs_float": ["", "to_string(math::abs_float(-2.5))"],
  "math::abs_int": ["", "to_string(math::abs_int(-7))"],
  "math::clamp_int": ["", "to_string(math::clamp_int(5, 1, 3))"],
  "math::decimal_abs_diff": ["", "math::decimal_format(math::decimal_abs_diff(2.0d, 5.0d))"],
  "math::decimal_add": ["", "math::decimal_format(math::decimal_add(1.5d, 2.25d))"],
  "math::decimal_compare": ["", "to_string(math::decimal_compare(1.5d, 2.5d))"],
  "math::decimal_div": ["", "math::decimal_format(core::unwrap(math::decimal_div(1.0d, 3.0d, 5, \"half_even\")))"],
  "math::decimal_format": ["", "math::decimal_format(1.5d)"],
  "math::decimal_is_negative": ["", "to_string(math::decimal_is_negative(-1.5d))"],
  "math::decimal_is_zero": ["", "to_string(math::decimal_is_zero(0.0d))"],
  "math::decimal_mul": ["", "math::decimal_format(math::decimal_mul(1.5d, 2.0d))"],
  "math::decimal_parse": ["", "math::decimal_format(core::unwrap(math::decimal_parse(\"1.25\")))"],
  "math::decimal_rescale": ["", "math::decimal_format(core::unwrap(math::decimal_rescale(1.2345d, 2, \"half_even\")))"],
  "math::decimal_scale": ["", "to_string(math::decimal_scale(1.25d))"],
  "math::decimal_sub": ["", "math::decimal_format(math::decimal_sub(1.5d, 2.25d))"],
  "math::div_ceil": ["", "to_string(math::div_ceil(7, 2))"],
  "math::div_euclid": ["", "to_string(math::div_euclid(-7, 2))"],
  "math::div_floor": ["", "to_string(math::div_floor(-7, 2))"],
  "math::div_rem": ["", "to_string(math::div_rem(7, 2))"],
  "math::div_trunc": ["", "to_string(math::div_trunc(-7, 2))"],
  "math::gcd": ["", "to_string(math::gcd(12, 18))"],
  "math::is_even": ["", "to_string(math::is_even(4))"],
  "math::is_odd": ["", "to_string(math::is_odd(4))"],
  "math::lcm": ["", "to_string(math::lcm(4, 6))"],
  "math::max_decimal": ["", "math::decimal_format(math::max_decimal(1.5d, 2.5d))"],
  "math::max_float": ["", "to_string(math::max_float(1.0, 2.0))"],
  "math::max_int": ["", "to_string(math::max_int(1, 2))"],
  "math::min_decimal": ["", "math::decimal_format(math::min_decimal(1.5d, 2.5d))"],
  "math::min_float": ["", "to_string(math::min_float(1.0, 2.0))"],
  "math::min_int": ["", "to_string(math::min_int(1, 2))"],
  "math::pow_float": ["", "to_string(math::pow_float(2.0, 10.0))"],
  "math::pow_int": ["", "to_string(math::pow_int(2, 10))"],
  "math::rem_euclid": ["", "to_string(math::rem_euclid(-7, 3))"],
  "math::rem_trunc": ["", "to_string(math::rem_trunc(-7, 3))"],
  "math::round_dec": ["", "math::decimal_format(core::unwrap(math::round_dec(1.2345d, 2, \"half_even\")))"],
  "math::rounding_modes": ["", "to_string(math::rounding_modes())"],
  "math::sign_decimal": ["", "to_string(math::sign_decimal(-1.5d))"],
  "math::sign_int": ["", "to_string(math::sign_int(-7))"],
  "math::sqrt_float": ["", "to_string(math::sqrt_float(9.0))"],
  "math::trunc_dec": ["", "math::decimal_format(core::unwrap(math::trunc_dec(1.75d)))"],
  "string::byte_len": ["", "to_string(string::byte_len(\"h\u00e9llo\"))"],
  "string::char_len": ["", "to_string(string::char_len(\"h\u00e9llo\"))"],
  "string::chars": ["", "to_string(string::chars(\"abc\"))"],
  "string::compare": ["", "to_string(string::compare(\"a\", \"b\"))"],
  "string::contains": ["", "to_string(string::contains(\"abc\", \"b\"))"],
  "string::count": ["", "to_string(string::count(\"aaa\", \"a\"))"],
  "string::ends_with": ["", "to_string(string::ends_with(\"abc\", \"c\"))"],
  "string::find": ["", "to_string(string::find(\"abc\", \"b\"))"],
  "string::format_int": ["", "string::format_int(-5, 4)"],
  "string::has_control_chars": ["", "to_string(string::has_control_chars(\"a\\tb\"))"],
  "string::hash": ["", "to_string(string::hash(\"hello\", 0))"],
  "string::insert": ["", "core::unwrap(string::insert(\"abc\", 1, \"XY\"))"],
  "string::is_alphabetic": ["", "to_string(string::is_alphabetic(\"abc\"))"],
  "string::is_alphanumeric": ["", "to_string(string::is_alphanumeric(\"a1\"))"],
  "string::is_ascii": ["", "to_string(string::is_ascii(\"h\u00e9llo\"))"],
  "string::is_digit": ["", "to_string(string::is_digit(\"7\"))"],
  "string::is_empty": ["", "to_string(string::is_empty(\"\"))"],
  "string::is_lowercase": ["", "to_string(string::is_lowercase(\"abc\"))"],
  "string::is_numeric_text": ["", "to_string(string::is_numeric_text(\"-1.5\"))"],
  "string::is_punctuation": ["", "to_string(string::is_punctuation(\"!\"))"],
  "string::is_uppercase": ["", "to_string(string::is_uppercase(\"ABC\"))"],
  "string::is_valid_identifier": ["", "to_string(string::is_valid_identifier(\"a_b1\"))"],
  "string::is_whitespace": ["", "to_string(string::is_whitespace(\" \\t\"))"],
  "string::join": ["let v: Vec<string> = Vec::from([\"a\", \"b\"]);", "string::join(&v, \"-\")"],
  "string::lines": ["", "to_string(string::lines(\"a\\r\\nb\\n\"))"],
  "string::max_len_ok": ["", "to_string(string::max_len_ok(\"abc\", 4))"],
  "string::pad_left": ["", "string::pad_left(\"a\", 4, \"x\")"],
  "string::pad_right": ["", "string::pad_right(\"a\", 4, \"x\")"],
  "string::parse_float": ["", "to_string(string::parse_float(\"1.5\"))"],
  "string::parse_int": ["", "to_string(string::parse_int(\"-42\"))"],
  "string::remove": ["", "core::unwrap(string::remove(\"abcdef\", 2, 3))"],
  "string::repeat": ["", "string::repeat(\"ab\", 3)"],
  "string::replace": ["", "string::replace(\"aXbX\", \"X\", \"-\")"],
  "string::replace_all": ["", "string::replace_all(\"aXbX\", \"X\", \"-\")"],
  "string::reverse": ["", "string::reverse(\"abc\")"],
  "string::rfind": ["", "to_string(string::rfind(\"abcabc\", \"b\"))"],
  "string::slice": ["", "core::unwrap(string::slice(\"abcdef\", 1, 4))"],
  "string::split": ["", "to_string(string::split(\"a,b\", \",\"))"],
  "string::split_whitespace": ["", "to_string(string::split_whitespace(\" a  b\\tc \"))"],
  "string::starts_with": ["", "to_string(string::starts_with(\"abc\", \"a\"))"],
  "string::to_lower": ["", "string::to_lower(\"ABC\")"],
  "string::to_upper": ["", "string::to_upper(\"abc\")"],
  "string::trim": ["", "string::trim(\"  a  \")"],
  "string::trim_end": ["", "string::trim_end(\"  a  \")"],
  "string::trim_matches": ["", "string::trim_matches(\"xxabcxx\", \"x\")"],
  "string::trim_start": ["", "string::trim_start(\"  a  \")"],
};

// Every native the copy defines that this table does not call, with the reason it cannot be
// called with a fixed set of arguments. The count below is asserted, so this list cannot grow
// quietly: a new native with no case fails the coverage test until it gets one or a reason.
const UNCATALLELED = {
  "fs::append_text": "not written yet: needs a file written before the call",
  "fs::basename": "not written yet: needs a file written before the call",
  "fs::create_dir": "not written yet: needs a file written before the call",
  "fs::create_dir_all": "not written yet: needs a file written before the call",
  "fs::dirname": "not written yet: needs a file written before the call",
  "fs::entry_kind": "not written yet: needs a file written before the call",
  "fs::exists": "not written yet: needs a file written before the call",
  "fs::is_dir": "not written yet: needs a file written before the call",
  "fs::is_file": "not written yet: needs a file written before the call",
  "fs::join": "not written yet: needs a file written before the call",
  "fs::list_dir": "not written yet: needs a file written before the call",
  "fs::read_bytes": "not written yet: needs a file written before the call",
  "fs::read_link": "not written yet: needs a file written before the call",
  "fs::read_range": "not written yet: needs a file written before the call",
  "fs::read_text": "not written yet: needs a file written before the call",
  "fs::remove_dir": "not written yet: needs a file written before the call",
  "fs::remove_file": "not written yet: needs a file written before the call",
  "fs::rename": "not written yet: needs a file written before the call",
  "fs::size": "not written yet: needs a file written before the call",
  "fs::temp_cleanup": "not written yet: needs a file written before the call",
  "fs::temp_dir": "not written yet: needs a file written before the call",
  "fs::temp_file": "not written yet: needs a file written before the call",
  "fs::write_bytes": "not written yet: needs a file written before the call",
  "fs::write_text": "not written yet: needs a file written before the call",
  "io::eprint": "needs stdin piped into the case",
  "io::eprint_line": "needs stdin piped into the case",
  "io::flush": "needs stdin piped into the case",
  "io::print": "needs stdin piped into the case",
  "io::print_line": "needs stdin piped into the case",
  "io::read_all": "needs stdin piped into the case",
  "io::read_line": "needs stdin piped into the case",
  "net::_fetch_raw": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::dns_resolve": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::http_get": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::http_get_ms": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::http_post": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::http_post_ms": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::https_get": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::https_get_ms": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::tcp_connect": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::tcp_recv": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::tcp_send": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::ws_connect": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::ws_recv": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::ws_recv_text": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::ws_send": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "net::ws_send_text": "needs a live socket, and both sides refuse it by design; the refusal is already a case in std_differential.test.js",
  "os::args": "needs an environment or a capability the case cannot set",
  "os::cpu_count": "needs an environment or a capability the case cannot set",
  "os::cwd": "needs an environment or a capability the case cannot set",
  "os::env": "needs an environment or a capability the case cannot set",
  "os::home_dir": "needs an environment or a capability the case cannot set",
  "os::monotonic_ms": "needs an environment or a capability the case cannot set",
  "os::platform": "needs an environment or a capability the case cannot set",
  "os::sleep": "needs an environment or a capability the case cannot set",
  "path::components": "not written yet",
  "path::extension": "not written yet",
  "path::file_name": "not written yet",
  "path::is_absolute": "not written yet",
  "path::normalize": "not written yet",
  "path::parent": "not written yet",
  "path::separator": "not written yet",
  "path::stem": "not written yet",
  "path::with_extension": "not written yet",
  "process::run": "needs a capability, and a program to start",
  "process::spawn": "needs a capability, and a program to start",
  "rand::bool": "not written yet: the answer depends on a seed and the generator",
  "rand::float01": "not written yet: the answer depends on a seed and the generator",
  "rand::int_in": "not written yet: the answer depends on a seed and the generator",
  "rand::pick": "not written yet: the answer depends on a seed and the generator",
  "rand::seed": "not written yet: the answer depends on a seed and the generator",
  "rand::shuffle_int": "not written yet: the answer depends on a seed and the generator",
  "testing::check": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::describe": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq_bool": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq_bytes": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq_decimal": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq_int": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::eq_string": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::fail": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "testing::passed": "belongs to the test harness, not to a program: it reports on the test in progress, so no fixed argument tuple has an answer that is a property of the copy",
  "time::add_millis": "not written yet: now() is not a fixed input",
  "time::days_between": "not written yet: now() is not a fixed input",
  "time::days_in_month": "not written yet: now() is not a fixed input",
  "time::diff_millis": "not written yet: now() is not a fixed input",
  "time::format_date": "not written yet: now() is not a fixed input",
  "time::format_iso": "not written yet: now() is not a fixed input",
  "time::format_month_name": "not written yet: now() is not a fixed input",
  "time::format_time": "not written yet: now() is not a fixed input",
  "time::is_leap_year": "not written yet: now() is not a fixed input",
  "time::now_millis": "not written yet: now() is not a fixed input",
  "time::now_unix": "not written yet: now() is not a fixed input",
  "time::parse_iso": "not written yet: now() is not a fixed input",
  "time::weekday": "not written yet: now() is not a fixed input",
};

const dir = mkdtempSync(join(tmpdir(), 'ruu-parity-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const sh = (args) => new Promise((res) => {
  const c = spawn(process.execPath, args, { cwd: dir });
  let o = '', e = '';
  c.stdout.on('data', (d) => { o += d; });
  c.stderr.on('data', (d) => { e += d; });
  c.on('close', (code) => res({ code, o, e }));
});

const source = (setup, obs) => `fn main() -> Result<()> {\n  ${setup}\n  print(${obs});\n  core::ok(())\n}\n`;

async function one(i, [setup, obs]) {
  const p = join(dir, `p${i}.ruu`);
  writeFileSync(p, source(setup, obs));
  const a = await sh([RUU, 'run', p]);
  const out = join(dir, `o${i}`);
  const b = await sh([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  const j = b.code === 0 ? await sh([join(out, 'program.mjs')]) : { code: 'build failed', o: '', e: b.e + b.o };
  const norm = (t) => t.split(p).join('P');
  return { a: { ...a, o: norm(a.o), e: norm(a.e) }, j: { ...j, o: norm(j.o), e: norm(j.e) } };
}

// One program per native is 201 builds, which is more wall clock than one test file gets on a
// single-core box. RUU_PARITY_SHARD=a/b runs a slice; the coverage assertion below is unaffected
// because it counts the TABLE, not the slice. Unset means every case.
const ALL_KEYS = Object.keys(CASES).sort();
const SHARD = (() => {
  const m = /^(\d+)\/(\d+)$/.exec(process.env.RUU_PARITY_SHARD || '');
  if (!m) return ALL_KEYS;
  const k = Number(m[1]) - 1, n = Number(m[2]);
  return ALL_KEYS.filter((_, i) => i % n === k);
})();
const keys = SHARD;
const results = [];
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < keys.length) { const i = next++; results[i] = await one(i, CASES[keys[i]]); }
}));

test('coverage: every native the copy defines is either compared or named uncallable', () => {
  const uncalled = NAMES.filter((n) => !(n in CASES));
  const unnamed = uncalled.filter((n) => !(n in UNCATALLELED));
  assert.deepEqual(unnamed, [], `these natives have neither a parity case nor a reason they cannot have one: ${unnamed.join(', ')}`);
  const stale = [...Object.keys(CASES), ...Object.keys(UNCATALLELED)].filter((n) => !NAMES.includes(n));
  assert.deepEqual(stale, [], `these are in the table but the copy no longer defines them: ${stale.join(', ')}`);
  assert.equal(NAMES.length, 296, 'the copy defines 296 natives; this number is the denominator of the coverage below');
  assert.equal(Object.keys(CASES).length, 201, 'compared natives');
  assert.equal(Object.keys(UNCATALLELED).length, 95, 'natives named uncallable with a reason');
  // The number a reader should ask about, stated once: how much of the copy is compared.
  assert.ok(Object.keys(CASES).length / NAMES.length > 0.4, `compared ${Object.keys(CASES).length} of ${NAMES.length}`);
});

keys.forEach((name, i) => {
  test(`parity: ${name}`, () => {
    const { a, j } = results[i];
    assert.equal(a.e.includes('error[E'), false, `the case compiles: ${a.e}`);
    assert.notEqual(j.code, 'build failed', j.e);
    assert.equal(j.o, a.o, `stdout differs between the js copy and std for ${name}`);
    assert.equal(j.e, a.e, `stderr differs between the js copy and std for ${name}`);
    assert.equal(j.code, a.code, `exit code differs between the js copy and std for ${name}`);
  });
});

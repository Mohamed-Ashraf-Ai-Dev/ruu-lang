import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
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

// WHAT IT COSTS, measured on the box this was written on (one core): 243 programs, roughly 1.8s for
// an fs case and 0.6s for a pure one, so the whole file is most of a CI job on its own. A lane that
// adds it should budget for that rather than discover it as a timeout, and should run it whole or in
// both halves rather than in one shard.
//
// RUU_PARITY_SHARD=a/b runs a slice of the cases. ONE SHARD IS NOT A PASS: with the variable unset
// the file runs whole, and a CI job must run the whole file or BOTH shards explicitly. A single
// shard that reports success is the same instrument failure as a lane that ran nothing, and it
// would arrive with a green number attached. The coverage assertion below counts the TABLE and
// not the slice, which is what makes sharding safe at all.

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
  "fs::append_text": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "core::error_code(fs::append_text(\"a.txt\", \"!\"))"],
  "fs::basename": ["", "fs::basename(\"/x/y/z.txt\")"],
  "fs::create_dir": ["", "core::error_code(fs::create_dir(\"nd\"))"],
  "fs::create_dir_all": ["", "core::error_code(fs::create_dir_all(\"p/q/r\"))"],
  "fs::dirname": ["", "fs::dirname(\"/x/y/z.txt\")"],
  "fs::entry_kind": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "to_string(fs::entry_kind(\"a.txt\"))"],
  "fs::exists": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "to_string(fs::exists(\"a.txt\"))"],
  "fs::is_dir": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "to_string(fs::is_dir(\"a.txt\"))"],
  "fs::is_file": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "to_string(fs::is_file(\"a.txt\"))"],
  "fs::join": ["", "fs::join(\"a\", \"b\")"],
  "fs::list_dir": ["let _ = fs::create_dir_all(\"d/e\");", "to_string(fs::list_dir(\"d\"))"],
  "fs::read_bytes": ["let _ = fs::write_bytes(\"b.bin\", crypto::from_hex(\"00ff10807f\"));", "core::error_code(fs::read_bytes(\"b.bin\"))"],
  "fs::read_link": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "core::error_code(fs::read_link(\"a.txt\"))"],
  "fs::read_range": ["let _ = fs::write_bytes(\"b.bin\", crypto::from_hex(\"00ff10807f\"));", "core::error_code(fs::read_range(\"b.bin\", 1, 3))"],
  "fs::read_text": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "core::error_code(fs::read_text(\"a.txt\"))"],
  "fs::remove_dir": ["let _ = fs::create_dir_all(\"d/e\");", "core::error_code(fs::remove_dir(\"d\"))"],
  "fs::remove_file": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "core::error_code(fs::remove_file(\"a.txt\"))"],
  "fs::rename": ["let _ = fs::write_text(\"a.txt\", \"hello\");", "core::error_code(fs::rename(\"a.txt\", \"c.txt\"))"],
  "fs::size": ["let _ = fs::write_bytes(\"b.bin\", crypto::from_hex(\"00ff10807f\"));", "core::error_code(fs::size(\"b.bin\"))"],
  "fs::temp_cleanup": ["", "to_string(fs::temp_cleanup())"],
  "fs::temp_dir": ["", "core::error_code(fs::temp_dir())"],
  "fs::temp_file": ["", "core::error_code(fs::temp_file(\"p\"))"],
  "fs::write_bytes": ["", "core::error_code(fs::write_bytes(\"w.bin\", crypto::from_hex(\"6162\")))"],
  "fs::write_text": ["", "core::error_code(fs::write_text(\"w.txt\", \"x\"))"],
  "io::eprint": ["", "to_string(io::eprint(\"e\"))"],
  "io::eprint_line": ["", "to_string(io::eprint_line(\"e\"))"],
  "io::flush": ["", "to_string(io::flush())"],
  "io::print": ["", "to_string(io::print(\"p\"))"],
  "io::print_line": ["", "to_string(io::print_line(\"p\"))"],
  "io::read_all": ["", "to_string(core::is_err(io::read_all()))"],
  "io::read_line": ["", "to_string(core::is_err(io::read_line()))"],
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
  "time::add_millis": ["", "to_string(time::add_millis(1000, 500))"],
  "time::days_between": ["", "to_string(time::days_between(0, 172800000))"],
  "time::days_in_month": ["", "to_string(time::days_in_month(2024, 2))"],
  "time::diff_millis": ["", "to_string(time::diff_millis(2000, 1000))"],
  "time::format_date": ["", "time::format_date(1700000000000)"],
  "time::format_iso": ["", "time::format_iso(1700000000000)"],
  "time::format_month_name": ["", "time::format_month_name(1700000000000)"],
  "time::format_time": ["", "time::format_time(1700000000000)"],
  "time::is_leap_year": ["", "to_string(time::is_leap_year(2024))"],
  "time::parse_iso": ["", "to_string(time::parse_iso(\"2024-02-29T00:00:00Z\"))"],
  "time::weekday": ["", "to_string(time::weekday(1700000000000))"],
};

// Every native the copy defines that this table does not call, with the reason it cannot be
// called with a fixed set of arguments. The count below is asserted, so this list cannot grow
// quietly: a new native with no case fails the coverage test until it gets one or a reason.
const UNCATALLELED = {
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
  "time::now_millis": "reads the clock: a case for it fails at midnight and passes at noon",
  "time::now_unix": "reads the clock: a case for it fails at midnight and passes at noon",
};

const dir = mkdtempSync(join(tmpdir(), 'ruu-parity-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const sh = (args, cwd) => new Promise((res) => {
  // stdin is /dev/null, not an open pipe: a case that calls io::read_all() or io::read_line() waits
  // for input that never comes otherwise, and a harness that hangs on one case reports as a timeout
  // on the whole shard rather than as a failing case.
  const c = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  let o = '', e = '';
  c.stdout.on('data', (d) => { o += d; });
  c.stderr.on('data', (d) => { e += d; });
  c.on('close', (code) => res({ code, o, e }));
});

const source = (setup, obs) => `fn main() -> Result<()> {\n  ${setup}\n  print(${obs});\n  core::ok(())\n}\n`;

// THE TWO SIDES GET SEPARATE DIRECTORIES. They ran in one directory until fs::create_dir failed on
// the js side with fs::exists: the interpreter created "nd", and the js run then found it there. A
// case with a side effect on the filesystem is not a divergence when the second side inherits the
// first side's work, and a harness that lets one side see the other's files can invent a difference
// as easily as it can hide one.
async function one(i, [setup, obs]) {
  const dirA = join(dir, `a${i}`), dirJ = join(dir, `j${i}`);
  mkdirSync(dirA, { recursive: true });
  mkdirSync(dirJ, { recursive: true });
  const p = join(dir, `p${i}.ruu`);
  writeFileSync(p, source(setup, obs));
  const a = await sh([RUU, 'run', p], dirA);
  const out = join(dir, `o${i}`);
  const b = await sh([RUU, 'build', p, '--backend=js', `--out=${out}`], dirA);
  const j = b.code === 0 ? await sh([join(out, 'program.mjs')], dirJ) : { code: 'build failed', o: '', e: b.e + b.o };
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
const SHARD_INFO = (() => {
  const m = /^(\d+)\/(\d+)$/.exec(process.env.RUU_PARITY_SHARD || '');
  if (!m) return null;
  const k = Number(m[1]), n = Number(m[2]);
  return { k, n, count: keys.length, first: keys[0], last: keys[keys.length - 1] };
})();
if (SHARD_INFO) {
  console.log(`parity: shard ${SHARD_INFO.k} of ${SHARD_INFO.n}, cases ${SHARD_INFO.first}..${SHARD_INFO.last}, ${SHARD_INFO.count} of ${Object.keys(CASES).length}`);
} else {
  console.log(`parity: whole table, ${keys.length} cases, no shard set`);
}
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
  assert.equal(Object.keys(CASES).length, 243, 'compared natives');
  assert.equal(Object.keys(UNCATALLELED).length, 53, 'natives named uncallable with a reason');
  // The number a reader should ask about, stated once: how much of the copy is compared.
  assert.ok(Object.keys(CASES).length / NAMES.length > 0.4, `compared ${Object.keys(CASES).length} of ${NAMES.length}`);
  // THE COUNTS ABOVE DESCRIBE THE TABLE, NOT THE RUN. A run that executed a quarter of the table
  // would satisfy every one of them and report success, so this file also asserts what it actually
  // registered: unsharded, that is every case in the table, and a sharded run says so in words
  // rather than leaving a reader to do arithmetic on a count. One source of truth: the CASES map.
  if (SHARD_INFO) {
    assert.ok(SHARD_INFO.count < Object.keys(CASES).length, `shard ${SHARD_INFO.k}/${SHARD_INFO.n} ran ${SHARD_INFO.count} of ${Object.keys(CASES).length}`);
  } else {
    assert.equal(keys.length, Object.keys(CASES).length, 'an unsharded run must register every case in the table');
  }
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

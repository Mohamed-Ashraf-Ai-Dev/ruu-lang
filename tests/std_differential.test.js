import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';
import { SIGNATURES } from '../std/signatures.js';

// Differential test: every std function whose parameters are plain values or vectors of
// them is called with 3-4 argument variants (edge cases included) by a generated Ruu
// program, once on the interpreter and once on the js backend. stdout, exit status and the
// trap position must be identical. Functions with opaque or generic parameter types (Map,
// StrSet, JsonValue, bytes, any) and the fs, io, crypto, testing and clock functions are
// covered by tests/std_audit.test.js instead, with hand-written programs.

const LITS = {
  int64: ['7', '-3', '0', '9223372036854775807'], uint32: ['3', '0', '40'], uint64: ['2', '0', '100'],
  float64: ['2.5', '-0.0', '1.0e10'], bool: ['true', 'false'],
  string: ['"héllo wörld"', '""', '"a,b,,c"', '"  x "'],
  decimal: ['12.345d', '-0.5d', '0.0d'],
  '&Vec<int64>': ['&v1', '&v0'], 'Vec<int64>': ['Vec::from([3, 1, 2, 3])', 'Vec::new()'],
  '&Vec<string>': ['&s1', '&s0'], 'Vec<string>': ['Vec::from(["b", "a", "b"])'],
  'Vec<decimal>': ['Vec::from([2.5d, 1.5d])'],
};
const SKIP = /^(fs::|io::|time::now|crypto::|testing::|wasm::)/;
// ffi:: needs an `unsafe` block (the checker's E0310 gate, docs/C_ABI.md), so the generated
// program wraps those calls instead of skipping them: the differential still covers them.
const UNSAFE = /^ffi::(open|sym|close|call_i64|call_f64)$/;
const gate = (n, call) => (UNSAFE.test(n) ? `unsafe { ${call} }` : call);
// rand:: draws from one global stream, so an unseeded call has no fixed answer to compare:
// tests/fixtures/std_llvm/rand_seeded.ruu covers it with a seed. The float functions that call
// the host libm can differ in the last bit between the JavaScript engine's libm and the native
// one (docs/STDLIB.md, "float"), so that fixture compares them with scaled digits instead of
// byte for byte here.
const NONDETERMINISTIC = /^rand::/;
const HOST_LIBM = /^float::(sin|cos|tan|asin|acos|atan|atan2|exp|exp2|ln|log2|log10|pow|cbrt|hypot)$/;
const names = Object.keys(SIGNATURES).filter((n) => !SKIP.test(n) && SIGNATURES[n].params.map(String).every((p) => LITS[p]));

const dir = mkdtempSync(join(tmpdir(), 'std-diff-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the generator covers a meaningful share of the std surface', () => {
  assert.ok(names.length >= 100, `only ${names.length} functions are generated`);
});

test('interpreter and js agree on every generated std call', () => {
  const bad = [];
  for (const n of names) {
    if (NONDETERMINISTIC.test(n) || HOST_LIBM.test(n)) continue;
    const ps = SIGNATURES[n].params.map(String);
    const calls = [...new Set([0, 1, 2, 3].map((k) => gate(n, `${n}(${ps.map((p) => LITS[p][k % LITS[p].length]).join(', ')})`)))];
    const src = `fn main() {\n  let v1: Vec<int64> = Vec::from([5, 2, 9, 2]);\n  let v0: Vec<int64> = Vec::new();\n  let s1: Vec<string> = Vec::from(["b", "a", "c"]);\n  let s0: Vec<string> = Vec::new();\n${calls.map((c) => `  print(to_string(${c}));`).join('\n')}\n}\n`;
    const f = join(dir, 'p.ruu');
    writeFileSync(f, src);
    const a = spawnSync(process.execPath, ['bin/ruu.js', 'run', f], { encoding: 'utf8' });
    if (a.status !== 0 && /error\[E/.test(a.stderr)) { bad.push(`${n}: generated program does not check: ${a.stderr.split('\n')[0]}`); continue; }
    const { optimized } = compileFileToIr(f);
    const art = getBackend('js').emit(optimized);
    const od = mkdtempSync(join(dir, 'o-'));
    for (const x of art.files) writeFileSync(join(od, x.path), x.contents);
    const b = spawnSync(process.execPath, [join(od, art.entry)], { encoding: 'utf8' });
    const trap = (s) => (s.match(/:(\d+):(\d+): runtime error (.*)$/m) ?? []).slice(1).join(':');
    if (a.stdout !== b.stdout || a.status !== b.status || trap(a.stderr) !== trap(b.stderr)) bad.push(n);
  }
  assert.deepEqual(bad, []);
});

// llvm and wasm share one lowering (wasm.js calls the llvm Generator). zig is not needed to
// ask that lowering whether it takes a program, so this runs everywhere. A std native the
// backend has no exact implementation of must be refused with a located error naming that
// native, never lowered to something else. The lowering takes the names below; when one more
// is added, it must leave this list on purpose (move it to the accepted set below).
const ACCEPTED_BY_LLVM = new Set([
  // float, path and rand are lowered by the same runtime the interpreter and js use.
  'float::pi', 'float::e', 'float::epsilon', 'float::max_value', 'float::min_positive', 'float::infinity',
  'float::nan', 'float::is_nan', 'float::is_finite', 'float::is_infinite', 'float::sign', 'float::abs',
  'float::floor', 'float::ceil', 'float::trunc', 'float::round', 'float::round_half_even', 'float::fract',
  'float::sqrt', 'float::cbrt', 'float::hypot', 'float::pow', 'float::sin', 'float::cos', 'float::tan',
  'float::asin', 'float::acos', 'float::atan', 'float::atan2', 'float::deg_to_rad', 'float::rad_to_deg',
  'float::exp', 'float::exp2', 'float::ln', 'float::log2', 'float::log10', 'float::lerp', 'float::clamp',
  'path::separator', 'path::is_absolute', 'path::normalize', 'path::file_name', 'path::extension', 'path::stem',
  'path::parent', 'path::with_extension', 'path::components',
  'rand::seed', 'rand::int_in', 'rand::pick', 'rand::float01', 'rand::bool', 'rand::shuffle_int',
  'math::abs_int', 'math::sign_int', 'math::min_int', 'math::max_int', 'math::min_float', 'math::max_float',
  'math::clamp_int', 'math::pow_int', 'math::is_even', 'math::is_odd', 'math::gcd', 'math::lcm',
  'math::div_floor', 'math::div_ceil', 'math::div_trunc', 'math::div_euclid', 'math::rem_trunc',
  'math::rem_euclid', 'math::div_rem',
  'math::abs_float', 'math::sqrt_float', 'string::repeat',
  'math::sign_decimal', 'math::decimal_scale', 'math::decimal_is_zero', 'math::decimal_is_negative',
  'collections::len', 'collections::is_empty', 'collections::contains_int', 'collections::contains_string',
  'collections::count_int', 'collections::sum_int', 'collections::sort_int', 'collections::unique_int',
  'string::contains', 'string::starts_with', 'string::ends_with', 'string::is_empty', 'string::char_len',
  'string::byte_len', 'string::count', 'string::trim', 'string::trim_start', 'string::trim_end',
  'string::reverse', 'string::find', 'string::rfind', 'string::chars', 'string::split', 'string::lines', 'string::slice', 'string::parse_int', 'string::parse_float', 'string::compare', 'collections::reverse', 'collections::concat', 'collections::get', 'collections::index_of_int', 'collections::index_of_string', 'collections::min_int', 'collections::max_int', 'collections::sort_string', 'collections::unique_string', 'string::to_upper', 'string::to_lower', 'math::abs_decimal', 'math::min_decimal', 'math::max_decimal', 'math::decimal_compare', 'math::decimal_add', 'math::decimal_sub', 'math::decimal_abs_diff', 'math::decimal_format', 'math::round_dec', 'math::decimal_rescale', 'math::trunc_dec', 'math::decimal_div', 'math::decimal_parse',
  'string::join', 'collections::map_new', 'collections::map_len', 'collections::map_set', 'collections::map_get', 'collections::map_has', 'collections::map_remove', 'collections::map_keys', 'collections::map_values', 'collections::map_pairs', 'collections::map_merge', 'collections::set_new', 'collections::set_len', 'collections::set_add', 'collections::set_has', 'collections::set_remove', 'collections::set_items', 'collections::set_union', 'collections::set_intersect', 'collections::set_difference', 'collections::set_is_subset',
  'fs::read_text', 'fs::read_bytes', 'fs::write_text', 'fs::write_bytes', 'fs::append_text', 'fs::exists', 'fs::is_file', 'fs::is_dir', 'fs::size', 'fs::list_dir', 'fs::create_dir', 'fs::create_dir_all', 'fs::remove_file', 'fs::remove_dir', 'fs::rename', 'fs::join', 'fs::basename', 'fs::dirname',
  'string::replace', 'string::replace_all', 'string::pad_left', 'string::pad_right', 'io::print', 'io::print_line', 'io::eprint', 'io::eprint_line', 'io::read_line', 'io::read_all', 'time::now_millis', 'time::now_unix', 'time::format_iso', 'time::parse_iso', 'time::format_date', 'time::format_time', 'time::format_month_name', 'time::weekday', 'time::diff_millis', 'time::add_millis', 'time::days_between', 'time::is_leap_year', 'time::days_in_month',
  'collections::smap_new', 'collections::smap_len', 'collections::smap_set', 'collections::smap_get', 'collections::smap_has', 'collections::smap_remove', 'collections::smap_keys', 'collections::smap_values', 'collections::smap_pairs', 'collections::smap_merge',
  'os::args', 'os::env', 'os::exit', 'process::run', 'process::spawn', 'ffi::open', 'ffi::sym', 'ffi::close', 'ffi::call_i64', 'ffi::call_f64', 'string::is_ascii', 'string::is_valid_identifier', 'string::is_numeric_text', 'string::has_control_chars', 'string::max_len_ok', 'string::is_alphabetic', 'string::is_digit', 'string::is_alphanumeric', 'string::is_whitespace', 'string::is_uppercase', 'string::is_lowercase', 'string::is_punctuation', 'string::format_int',
  'math::decimal_mul', 'math::rounding_modes', 'collections::sort_decimal',
  'net::https_get',
  'img::width', 'img::height', 'img::px', 'img::blit', 'img::blit_rect', 'img::blit_rect_scaled', 'img::free',
  'text::font_free', 'text::font_glyphs', 'text::font_ascent', 'text::font_descent', 'text::font_height',
  'text::shape', 'text::run_free', 'text::run_len', 'text::run_width', 'text::run_rtl', 'text::run_gid',
  'text::run_xadv', 'text::run_xoff', 'text::run_yoff', 'text::run_cluster', 'text::glyph_render',
  'text::bm_w', 'text::bm_h', 'text::bm_left', 'text::bm_top', 'text::bm_px', 'text::bm_free',
  'crypto::hkdf_sha256', 'crypto::ed25519_generate', 'crypto::ed25519_public', 'crypto::ed25519_sign', 'crypto::ed25519_verify',
  'json::parse', 'json::null', 'json::bool', 'json::int', 'json::float', 'json::decimal', 'json::as_decimal', 'json::str', 'json::arr', 'json::obj', 'json::stringify', 'json::stringify_pretty', 'json::kind', 'json::is_null', 'json::as_int', 'json::as_float', 'json::as_string', 'json::as_bool', 'json::array_len', 'json::object_len', 'json::object_keys', 'json::get', 'json::at',
  'binary::len', 'binary::get', 'binary::slice', 'binary::concat', 'binary::repeat', 'binary::zero', 'binary::copy', 'binary::from_utf8', 'binary::to_utf8', 'binary::hex_encode', 'binary::hex_decode', 'binary::base64_encode', 'binary::base64_decode', 'binary::xor', 'binary::compare', 'binary::equal_ct', 'binary::u32_be', 'binary::u32_from_be', 'binary::u64_be', 'binary::u64_from_be',
  'sql::open', 'sql::close', 'sql::exec', 'sql::prepare', 'sql::bind_text', 'sql::bind_int', 'sql::bind_float', 'sql::bind_null', 'sql::step', 'sql::reset', 'sql::clear_bindings', 'sql::column_count', 'sql::column_name', 'sql::column_type', 'sql::column_int', 'sql::column_float', 'sql::column_text', 'sql::column_bytes', 'sql::finalize', 'sql::errmsg', 'sql::changes', 'sql::last_insert_id', 'sql::libversion',
  'collections::slice', 'net::http_get', 'net::http_post',
  'net::dns_resolve', 'net::tcp_connect', 'net::tcp_send', 'net::tcp_recv', 'net::tcp_close',
  'net::ws_connect', 'net::ws_send_text', 'net::ws_send', 'net::ws_recv', 'net::ws_recv_text', 'net::ws_close', 'crypto::from_hex', 'crypto::secure_id', 'crypto::secure_id_parse', 'crypto::prove', 'crypto::verify_proof', 'crypto::verified_payload', 'crypto::proof_to_bytes', 'crypto::proof_from_bytes', 'crypto::to_hex', 'crypto::utf8', 'crypto::secret_from_bytes', 'crypto::secret_copy', 'crypto::reveal', 'crypto::secret_len', 'crypto::secret_eq', 'crypto::sha256', 'crypto::sha512', 'crypto::hmac_sha256', 'crypto::sha3_256', 'crypto::blake2b', 'crypto::argon2id', 'crypto::aead_seal', 'crypto::aead_open', 'crypto::aes_gcm_seal', 'crypto::aes_gcm_open', 'math::pow_float', 'crypto::random_bytes', 'crypto::random_secret',
]);

test('llvm and wasm refuse each std native they do not implement, located and by name', async () => {
  const { llvmInternals } = await import('../compiler/backend/llvm.js');
  const wrong = [];
  for (const n of names) {
    const ps = SIGNATURES[n].params.map(String);
    // A Map or StrSet has no text form on llvm, so the two constructors are probed through their length.
    const call = gate(n, `${n}(${ps.map((p) => LITS[p][0]).join(', ')})`);
    const shown = n === 'collections::map_new' ? `collections::map_len(${call})` : n === 'collections::set_new' ? `collections::set_len(${call})` : n === 'collections::smap_new' ? `collections::smap_len(${call})` : call;
    // A call that answers unit has nothing to print, so it stands as its own statement.
    const printIt = SIGNATURES[n].ret === '()' ? `${call};\n  print("called");` : `print(to_string(${shown}));`;
    const src = `fn main() {\n  let v1: Vec<int64> = Vec::from([5, 2]);\n  let s1: Vec<string> = Vec::from(["b"]);\n  ${printIt}\n}\n`;
    const f = join(dir, 'q.ruu');
    writeFileSync(f, src);
    const { optimized } = compileFileToIr(f);
    let msg = null;
    try { new llvmInternals.Generator(optimized.env).program(optimized.program); } catch (e) { msg = String(e.message); }
    // core::err makes a Result<never>: with no typed Result around it the backend refuses it at
    // the enum (located, not named), and in a typed Result it is lowered on purpose, with the
    // never payload slot zeroed (tests/fixtures/std_llvm/never_result.ruu runs it under zig).
    if (n === 'core::err' && (!msg || /at \d+:\d+/.test(msg))) continue;
    if (ACCEPTED_BY_LLVM.has(n)) { if (msg) wrong.push(`${n}: expected to be accepted: ${msg}`); continue; }
    if (!msg) wrong.push(`${n}: lowered without an implementation`);
    else if (!msg.includes(`'${n}'`) || !/at \d+:\d+/.test(msg)) wrong.push(`${n}: refusal is not located and named: ${msg.slice(0, 100)}`);
  }
  assert.deepEqual(wrong, []);
});

test('the llvm lowering still accepts a program with no std call (control)', async () => {
  const { llvmInternals } = await import('../compiler/backend/llvm.js');
  const f = join(dir, 'c.ruu');
  writeFileSync(f, 'fn main() {\n  let v: Vec<int64> = Vec::from([5, 2]);\n  print(to_string(len(v)));\n}\n');
  const { optimized } = compileFileToIr(f);
  new llvmInternals.Generator(optimized.env).program(optimized.program);
});

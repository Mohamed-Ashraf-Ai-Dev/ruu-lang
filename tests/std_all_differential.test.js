import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runChild, describeExit } from './_child_run.js';

// Differential test over every std function (the older std_differential.test.js covers a different set): each case is one std call (usually with input that
// makes it fail) printed between two marker lines. The interpreter and the js build must give
// the same stdout, stderr (a trap text with its line and column) and exit code, and neither may
// let an Err Result leak into a plain value: no "[object Object]", no "Result::Err(...)", no
// raw host error. A case that traps is fine as long as both trap alike. Add a case whenever a
// std function is added or a new way to make one fail is found.
// Each case is [label, setup, expression that prints as a string].
//
// WHICH PAIR THIS COMPARES, AND WHAT THAT CANNOT SEE. The two sides here are the interpreter and the
// js BUILD, so a divergence between them is caught and a mistake BOTH make is not: a differential
// cannot fail on a case where its two sides agree. When the fs:: cases were added, the interpreter and
// the js build both answered std::nul_in_string for a file that was invalid UTF-8 and held a NUL, so
// all ten fs cases passed at a tree where the interpreter and llvm disagreed - and this file does not
// run llvm. What caught it was putting the fixed std/filesystem.js into that tree and leaving the js
// copy old: 96 of 97 cases red. So when you add a case, know which pair you are comparing. Agreement
// here is evidence about those two sides, not about every backend, and a case whose two sides can both
// be wrong in the same way is a check that cannot fail for the thing it was built for.
const NINES = '99999999999999999999999999999999999999d';
const TINY = '0.00000000000000000000000000000000000001d';
export const CASES = [
  ['math::decimal_mul scale', '', `math::decimal_format(math::decimal_mul(${TINY}, ${TINY}))`],
  ['math::decimal_mul overflow', '', `math::decimal_format(math::decimal_mul(${NINES}, ${NINES}))`],
  ['math::decimal_add overflow', '', `math::decimal_format(math::decimal_add(${NINES}, ${NINES}))`],
  ['math::decimal_sub overflow', '', `math::decimal_format(math::decimal_sub(${NINES}, -${NINES}))`],
  ['math::decimal_abs_diff overflow', '', `math::decimal_format(math::decimal_abs_diff(${NINES}, -${NINES}))`],
  ['math::abs_decimal ok', '', `math::decimal_format(math::abs_decimal(-${NINES}))`],
  ['math::sign_decimal', '', `to_string(math::sign_decimal(-${NINES}))`],
  ['math::decimal_compare', '', `to_string(math::decimal_compare(${NINES}, ${TINY}))`],
  ['math::decimal_scale', '', `to_string(math::decimal_scale(${TINY}))`],
  ['math::min_float nan-free', '', 'to_string(math::min_float(1.0, 2.0))'],
  ['math::sign_int min', '', 'to_string(math::sign_int(-9223372036854775807 - 1))'],
  ['math::is_even min', '', 'to_string(math::is_even(-9223372036854775807 - 1))'],
  ['string::format_int huge width', '', 'string::format_int(5, 4294967296)'],
  ['string::format_int big width', '', 'string::format_int(5, 1099511627776)'],
  ['string::format_int ok', '', 'string::format_int(-5, 4)'],
  ['string::repeat huge', '', 'string::repeat("abc", 4294967295)'],
  ['string::pad_left huge', '', 'string::pad_left("a", 1099511627776, "x")'],
  ['string::pad_right huge', '', 'string::pad_right("a", 4294967296, "x")'],
  ['string::split empty sep', '', 'to_string(string::split("abc", "").len())'],
  ['string::join', 'let v: Vec<string> = Vec::from(["a", "b"]);', 'string::join(&v, "")'],
  ['process::run without the capability', 'let av: Vec<string> = Vec::from(["sh", "-c", "exit 0"]);', 'core::error_code(process::run(&av))'],
  ['process::spawn without the capability', 'let av: Vec<string> = Vec::from(["sh", "-c", "exit 0"]);', 'core::error_code(process::spawn(&av))'],
  ['ffi::open on the interpreter and js', '', 'core::error_code(unsafe { ffi::open("/nonexistent/libruu-x.so") })'],
  ['ffi::sym on a handle that was never opened', '', 'core::error_code(unsafe { ffi::sym(0, "x") })'],
  ['string::find empty', '', 'to_string(string::find("abc", "") ?? 99)'],
  ['string::rfind empty', '', 'to_string(string::rfind("abc", "") ?? 99)'],
  ['string::count empty', '', 'to_string(string::count("abc", ""))'],
  ['string::contains empty', '', 'to_string(string::contains("abc", ""))'],
  ['string::chars', '', 'to_string(string::chars("a😀").len())'],
  ['string::lines', '', 'to_string(string::lines("a\\nb\\r\\nc").len())'],
  ['string::compare', '', 'to_string(string::compare("a", "b"))'],
  ['json::float nan', '', 'json::kind(json::float(0.0 / 0.0))'],
  ['json::float huge', '', 'json::kind(json::float(1.0e308 * 10.0))'],
  ['json::obj mismatch', 'let ks: Vec<string> = Vec::from(["a"]); let vs: Vec<JsonValue> = Vec::new();', 'json::kind(json::obj(ks, vs))'],
  ['json::obj dup keys', 'let ks: Vec<string> = Vec::from(["a", "a"]); let vs: Vec<JsonValue> = Vec::from([json::null(), json::null()]);', 'json::kind(json::obj(ks, vs))'],
  ['json::get on null', '', 'to_string(core::is_none(json::get(json::null(), "a")))'],
  ['json::get missing', 'let ks: Vec<string> = Vec::from(["a"]); let vs: Vec<JsonValue> = Vec::from([json::null()]);', 'to_string(core::is_none(json::get(json::obj(ks, vs), "b")))'],
  ['json::at on null', '', 'to_string(core::is_none(json::at(json::null(), 0)))'],
  ['json::at out of range', 'let vs: Vec<JsonValue> = Vec::from([json::null()]);', 'to_string(core::is_none(json::at(json::arr(vs), 5)))'],
  ['json::at huge index', 'let vs: Vec<JsonValue> = Vec::from([json::null()]);', 'to_string(core::is_none(json::at(json::arr(vs), 18446744073709551615)))'],
  ['json::kind', '', 'json::kind(json::int(3))'],
  ['binary::repeat huge', '', 'to_string(binary::len(binary::repeat(binary::from_utf8("abc"), 4294967295)))'],
  ['binary::zero huge', '', 'to_string(binary::len(binary::zero(18446744073709551615)))'],
  ['binary::zero big', '', 'to_string(binary::len(binary::zero(1099511627776)))'],
  ['binary::u32_be', '', 'binary::hex_encode(binary::u32_be(4294967295))'],
  ['binary::compare', '', 'to_string(binary::compare(binary::from_utf8("a"), binary::from_utf8("b")))'],
  ['binary::equal_ct', '', 'to_string(binary::equal_ct(binary::from_utf8("a"), binary::from_utf8("ab")))'],
  ['collections::map_get missing', 'let m = collections::map_new();', 'to_string(collections::map_get(m, "x") ?? -1)'],
  ['collections::map_set big', 'let m = collections::map_set(collections::map_new(), "k", 9223372036854775807);', 'to_string(collections::map_get(m, "k") ?? -1)'],
  ['collections::min_int empty', 'let v: Vec<int64> = Vec::new();', 'to_string(collections::min_int(&v) ?? -1)'],
  ['collections::index_of_int', 'let v: Vec<int64> = Vec::from([1, 2]);', 'to_string(collections::index_of_int(&v, 9) ?? 99)'],
  ['collections::sort_decimal', 'let v: Vec<decimal> = Vec::from([2.5d, 1.5d]);', 'math::decimal_format(collections::sort_decimal(v).get(0) ?? 0d)'],
  ['collections::set_has', 'let s = collections::set_add(collections::set_new(), "a");', 'to_string(collections::set_has(s, "b"))'],
  ['time::format_iso ok edge', '', 'time::format_iso(-62167219200000)'],
  ['time::weekday ok', '', 'time::weekday(0)'],
  ['time::format_iso i64 max', '', 'time::format_iso(9223372036854775807)'],
  ['time::diff_millis overflow', '', 'to_string(time::diff_millis(9223372036854775807, -9223372036854775807))'],
  ['time::is_leap_year 0', '', 'to_string(time::is_leap_year(0))'],
  ['core::type_name', '', 'core::type_name(5)'],
  ['core::equal', '', 'to_string(core::equal(1, 2))'],
  ['core::unwrap_or err', 'let r: Result<int64> = core::err("c", "m");', 'to_string(core::unwrap_or(r, 7))'],
  ['core::error_code', 'let r: Result<int64> = core::err("c", "m");', 'core::error_code(r)'],
  ['core::error_message ok', 'let r: Result<int64> = core::ok(1);', 'core::error_message(r)'],
  ['core::error_code ok', 'let r: Result<int64> = core::ok(1);', 'core::error_code(r)'],
  ['core::is_none', '', 'to_string(core::is_none(5))'],
  ['core::or_else', 'let o: ?int64 = none;', 'to_string(core::or_else(o, 3))'],
  ['math::pow_int overflow', '', 'to_string(core::is_err(math::pow_int(2, 70)))'],
  ['math::gcd min', '', 'to_string(core::is_err(math::gcd(-9223372036854775807 - 1, 0)))'],
  ['math::abs_float nan', '', 'to_string(math::abs_float(0.0 / 0.0))'],
  ['math::sqrt_float neg', '', 'to_string(math::sqrt_float(-1.0))'],
  ['math::pow_float range', '', 'to_string(math::pow_float(0.0, -1.0))'],
  ['math::min_float', '', 'to_string(math::min_float(1.0, 0.0 / 0.0))'],
  ['math::max_float', '', 'to_string(math::max_float(1.0, 0.0 / 0.0))'],
  ['math::rounding_modes', '', 'to_string(math::rounding_modes().len())'],
  ['float::round half away', '', 'to_string(float::round(-2.5))'],
  ['float::round_half_even ties', '', 'to_string(float::round_half_even(2.5)) + " " + to_string(float::round_half_even(-3.5))'],
  ['float::fract of an infinity', '', 'to_string(float::fract(1.0 / 0.0))'],
  ['float::clamp reversed bounds', '', 'to_string(float::clamp(2.0, 3.0, 1.0))'],
  ['float::sign of nan', '', 'to_string(float::sign(0.0 / 0.0))'],
  ['path::normalize climbs past the root', '', 'path::normalize("/../../a/./b/..")'],
  ['path::stem of a hidden name', '', 'path::stem(".bashrc")'],
  ['path::with_extension to nothing', '', 'path::with_extension("a/b.txt", "")'],
  ['path::components of a root', '', 'to_string(path::components("/"))'],
  ['path::parent of a bare name', '', 'path::parent("a")'],
  ['rand::int_in reversed', '', 'core::error_code(rand::int_in(5, 1))'],
  ['rand::pick zero', '', 'core::error_code(rand::pick(0))'],
  ['rand::seeded shuffle', 'rand::seed(42);', 'to_string(rand::shuffle_int(Vec::from([1, 2, 3, 4, 5])))'],
  // fs:: had no case in this table at all until these lines, and that is where the one real
  // divergence lived: a file that is both invalid UTF-8 and NUL-bearing answered fs::not_utf8 on
  // the native backends and std::nul_in_string on the interpreter, and the js backend - which runs
  // its own copy of std, compiler/backend/runtime.js - answered the old way too. A namespace with
  // no case is a namespace nobody has compared. Each case writes its own file so the order of
  // cases cannot decide the answer.
  ['fs::read_text bytes that are not utf8', 'let _ = fs::write_bytes("u.bin", crypto::from_hex("ff10807f"));', 'core::error_code(fs::read_text("u.bin"))'],
  ['fs::read_text a NUL in text that decodes', 'let _ = fs::write_bytes("n.bin", crypto::from_hex("00616263"));', 'core::error_code(fs::read_text("n.bin"))'],
  ['fs::read_text not utf8 and a NUL', 'let _ = fs::write_bytes("b.bin", crypto::from_hex("00ff10807f"));', 'core::error_code(fs::read_text("b.bin"))'],
  ['fs::read_text missing file', '', 'core::error_code(fs::read_text("nope.bin"))'],
  ['fs::read_text ok', 'let _ = fs::write_text("ok.txt", "hi");', 'core::error_code(fs::read_text("ok.txt"))'],
  ['fs::read_bytes round trip', 'let _ = fs::write_bytes("rb.bin", crypto::from_hex("00ff10807f"));', 'core::error_code(fs::read_bytes("rb.bin"))'],
  ['fs::read_range negative offset', 'let _ = fs::write_bytes("r.bin", crypto::from_hex("0102030405"));', 'core::error_code(fs::read_range("r.bin", -1, 2))'],
  ['fs::read_range past the end', 'let _ = fs::write_bytes("r2.bin", crypto::from_hex("0102030405"));', 'core::error_code(fs::read_range("r2.bin", 4, 100))'],
  ['fs::size of a missing file', '', 'core::error_code(fs::size("nope.bin"))'],
  ['fs::remove a missing file', '', 'core::error_code(fs::remove_file("nope.bin"))'],
];

const dir = mkdtempSync(join(tmpdir(), 'ruu-stddiff-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
// cwd is the case directory, so a case that writes a file writes it here and not in the tree.
const sh = (args) => runChild(args, { cwd: dir });
async function one(i, [, setup, obs]) {
  const p = join(dir, `c${i}.ruu`);
  writeFileSync(p, `fn main() {\n  ${setup}\n  print("before");\n  print(${obs});\n  print("after");\n}\n`);
  const a = await sh([RUU, 'run', p]);
  const out = join(dir, `o${i}`);
  const b = await sh([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  const j = b.code === 0 ? await sh([join(out, 'program.mjs')]) : { code: 'build failed', o: '', e: b.e + b.o };
  const norm = (t) => t.split(p).join('P');
  return { p, a: { ...a, o: norm(a.o), e: norm(a.e) }, j: { ...j, o: norm(j.o), e: norm(j.e) } };
}
// A leak is a Result or an optional reaching a plain value.
//
// Result:: here is BELT AND BRACES, NOT A CAUGHT BUG, and it has NO WITNESS. That is deliberate and
// it is written down so the next reader does not assume something proved it. The defect it was
// widened for - core::unwrap did not unwrap on the js backend, so `core::unwrap(string::insert(...))`
// printed `Result::Ok(aXYbc)` where the interpreter printed `aXYbc` - was caught by the stdout
// comparison above, because the two sides DISAGREED. A case that would demonstrate this regex entry
// has to be one where both sides leak an Ok identically, and a leak the two sides share is a leak in
// std itself: a different finding, and none is known. Manufacturing one to justify a line of regex
// would be backwards.
// So: this list is a net, not a proof. What it is for is the leak both sides make at once, which no
// comparison between the two sides can see. The parity test in std_parity.test.js compares answers
// instead of looking for shapes, and it is the better instrument; this is the second net.
const LEAK = /\[object Object\]|Result::|StdError|internal error|TypeError|Cannot read propert|undefined/;
// ONE SUBTEST PER CASE, AND THE WORK INSIDE IT. The whole file used to build and run all 97 cases in a
// collection phase before a single test existed. Two things followed from that, both measured: a run
// killed in the collection phase reported NOTHING - an ad-hoc `timeout 45 node --test ...` gives TAP
// with zero cases and no summary - and the duration the reporter printed for a case was the assertion
// only, 0.02 to 3.03 ms, while the phase that took the file's whole minute went unmeasured. Making
// the case the unit that runs fixes both: a killed run names the cases it got through, and a case's
// duration is its own build and two runs.
//
// WHAT IS NOT KNOWN, and must not be written as if it were: the 62.1 s INCOMPLETE that started this
// has NO identified cause. The tree's own ceiling is 1800 s per file (tests/run-tests.mjs,
// FILE_CEILING_S, overridable by RUU_TEST_FILE_TIMEOUT_S) and no workflow lowers it, so the 60 second
// figure in the history came from an ad-hoc `timeout 60` wrapper used in the experiments that
// measured this file - not from the harness. The two kill modes are measured; the cause of that
// particular INCOMPLETE is not.
//
// Six at a time, which is what the collection phase used: the box is 2 GB and a wider fan-out is what
// would turn a slow run into a killed one.
test('std differential over every std function', { concurrency: 6 }, async (t) => {
  await Promise.all(CASES.map(([label], i) => t.test(`std differential: ${label}`, async () => {
    const { a, j } = await one(i, CASES[i]);
    assert.equal(a.e.includes('error[E'), false, `the program compiles: ${a.e}`);
    assert.notEqual(j.code, 'build failed', j.e);
    // A KILL IS NOT A DIVERGENCE, and the signal is named first so the case is not blamed for it.
    assert.equal(a.signal, null, `${describeExit(a)} on case "${label}" (interpreter)`);
    assert.equal(j.signal, null, `${describeExit(j)} on case "${label}" (js)`);
    assert.doesNotMatch(a.o + a.e, LEAK, 'interpreter output leaks an Err or a host error');
    assert.doesNotMatch(j.o + j.e, LEAK, 'js output leaks an Err or a host error');
    assert.equal(j.o, a.o, 'stdout differs between js and the interpreter');
    assert.equal(j.e, a.e, 'stderr (trap text or position) differs between js and the interpreter');
    assert.equal(j.code, a.code, 'exit code differs');
  })));
});

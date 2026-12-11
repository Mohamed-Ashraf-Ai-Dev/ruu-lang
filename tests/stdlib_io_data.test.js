// io, filesystem, time, json, binary and testing helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry } from '../std/registry.js';
import { decFromText, decToText } from '../std/values.js';
import { Trap } from '../compiler/interpreter/errors.js';

function harness(opts = {}) {
  const out = [], errs = [];
  let input = opts.input ?? '';
  const reg = createRegistry({
    out: (s) => out.push(s),
    err: (s) => errs.push(s),
    readStdin: (all) => {
      if (input === '') return null;
      if (all) { const rest = input; input = ''; return rest; }
      const at = input.indexOf('\n');
      if (at < 0) { const line = input; input = ''; return line; }
      const line = input.slice(0, at + 1);
      input = input.slice(at + 1);
      return line;
    },
    now: opts.now ?? (() => 1700000000000n),
    fsRoot: opts.fsRoot,
  });
  return { reg, out, errs, call: (name, ...args) => reg.call(name, args) };
}
const okVal = (r) => {
  assert.ok(r && r.$e === 'Result', 'expected a Result');
  assert.equal(r.tag, 'Ok', r.tag === 'Err' ? `${r.vals[0].f.code}: ${r.vals[0].f.message}` : 'not Ok');
  return r.vals[0];
};
const errCode = (r) => {
  assert.ok(r && r.$e === 'Result', 'expected a Result');
  assert.equal(r.tag, 'Err', 'expected Err');
  return r.vals[0].f.code;
};
const vec = (...items) => ({ $vec: items });
const items = (v) => v.$vec;

test('io writes through the registry streams and reads lines', () => {
  const { call, out, errs } = harness({ input: 'one\ntwo\nrest of it' });
  assert.equal(call('io::print', 'a'), undefined);
  call('io::print_line', 'b');
  call('io::eprint', 'c');
  call('io::eprint_line', 'd');
  assert.deepEqual(out, ['a', 'b\n']);
  assert.deepEqual(errs, ['c', 'd\n']);
  assert.equal(okVal(call('io::read_line')), 'one');
  assert.equal(okVal(call('io::read_line')), 'two');
  assert.equal(okVal(call('io::read_line')), 'rest of it');
  assert.equal(errCode(call('io::read_line')), 'io::eof');
  assert.equal(errCode(call('io::print', 1n)), 'std::bad_arg');
});

test('io::read_all returns what is left, and an empty string at the end', () => {
  const { call } = harness({ input: 'a\nb' });
  assert.equal(okVal(call('io::read_all')), 'a\nb');
  assert.equal(okVal(call('io::read_all')), '');
});

test('filesystem: write, read, append, list, size and remove, with clear errors', () => {
  const root = mkdtempSync(join(tmpdir(), 'ruu-fs-'));
  const { call } = harness({ fsRoot: root });
  try {
    assert.equal(call('fs::exists', 'a.txt'), false);
    assert.equal(errCode(call('fs::read_text', 'a.txt')), 'fs::not_found');
    assert.equal(okVal(call('fs::write_text', 'a.txt', 'hello')), undefined);
    assert.equal(call('fs::exists', 'a.txt'), true);
    assert.equal(call('fs::is_file', 'a.txt'), true);
    assert.equal(call('fs::is_dir', 'a.txt'), false);
    assert.equal(okVal(call('fs::read_text', 'a.txt')), 'hello');
    assert.equal(okVal(call('fs::append_text', 'a.txt', ' world')), undefined);
    assert.equal(okVal(call('fs::read_text', 'a.txt')), 'hello world');
    assert.equal(okVal(call('fs::size', 'a.txt')), 11n);
    assert.equal(okVal(call('fs::write_bytes', 'b.bin', new Uint8Array([1, 2, 3]))), undefined);
    assert.deepEqual([...okVal(call('fs::read_bytes', 'b.bin'))], [1, 2, 3]);
    assert.equal(okVal(call('fs::create_dir', 'sub')), undefined);
    assert.equal(errCode(call('fs::create_dir', 'sub')), 'fs::exists');
    assert.equal(okVal(call('fs::write_text', 'sub/x.txt', 'x')), undefined);
    assert.deepEqual(items(okVal(call('fs::list_dir', '.'))), ['a.txt', 'b.bin', 'sub']);
    assert.equal(errCode(call('fs::list_dir', 'a.txt')), 'fs::not_a_dir');
    assert.equal(errCode(call('fs::read_text', 'sub')), 'fs::is_dir');
    assert.equal(okVal(call('fs::rename', 'b.bin', 'c.bin')), undefined);
    assert.equal(call('fs::exists', 'b.bin'), false);
    // A failed rename names both ends: the destination is usually the half that
    // is wrong, and a message carrying only the source cannot be acted on. It also names the
    // root, because the paths in it are the ones the program wrote: a file that sits next to
    // the source still reads as missing, and the root is the directory to look in.
    const badRename = call('fs::rename', 'c.bin', 'nope/d.bin');
    assert.equal(badRename.vals[0].f.code, 'fs::not_found');
    assert.equal(badRename.vals[0].f.message,
      `no such file or directory: c.bin -> nope/d.bin (fs:: is rooted at ${root})`);
    assert.equal(okVal(call('fs::remove_file', 'c.bin')), undefined);
    assert.equal(errCode(call('fs::remove_file', 'c.bin')), 'fs::not_found');
    assert.equal(errCode(call('fs::remove_dir', 'sub')), 'fs::io', 'a non-empty directory is refused');
    assert.equal(errCode(call('fs::remove_file', 'sub')), 'fs::is_dir', 'remove_file on a directory says so');
    assert.equal(okVal(call('fs::create_dir', 'sub/empty')), undefined);
    assert.equal(okVal(call('fs::remove_dir', 'sub/empty')), undefined);
    assert.equal(call('fs::join', 'a', 'b'), join('a', 'b'));
    assert.equal(call('fs::basename', '/x/y.txt'), 'y.txt');
    assert.equal(call('fs::dirname', '/x/y.txt'), '/x');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('filesystem: a root confines every path', () => {
  const root = mkdtempSync(join(tmpdir(), 'ruu-root-'));
  const { call } = harness({ fsRoot: root });
  try {
    assert.equal(errCode(call('fs::read_text', '../escape.txt')), 'fs::outside_root');
    assert.equal(errCode(call('fs::read_text', 'a/../../escape.txt')), 'fs::outside_root');
    assert.equal(errCode(call('fs::write_text', '/etc/passwd', 'x')), 'fs::outside_root');
    assert.equal(errCode(call('fs::read_text', '')), 'fs::bad_path');
    assert.equal(errCode(call('fs::read_text', 'a\0b')), 'fs::bad_path');
    // The predicates answer a bool, so a path they cannot use is `false`; the
    // loud error stays on the functions that open the path.
    assert.equal(call('fs::exists', '../escape.txt'), false);
    assert.equal(call('fs::is_file', '../escape.txt'), false);
    assert.equal(call('fs::is_dir', '../escape.txt'), false);
    assert.equal(call('fs::exists', ''), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('filesystem: a root given with a trailing separator still works', () => {
  const root = mkdtempSync(join(tmpdir(), 'ruu-slash-'));
  const { call } = harness({ fsRoot: root + '/' });
  try {
    assert.equal(okVal(call('fs::write_text', 'a.txt', 'x')), undefined);
    assert.equal(call('fs::exists', 'a.txt'), true);
    assert.equal(okVal(call('fs::read_text', 'a.txt')), 'x');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('filesystem: the pure path helpers are total', () => {
  const { call } = harness();
  assert.equal(call('fs::join', '', ''), '.');
  assert.equal(call('fs::join', 'a', ''), 'a');
  assert.equal(call('fs::basename', ''), '');
  assert.equal(call('fs::dirname', ''), '.');
  assert.equal(errCode(call('fs::join', 1n, 'a')), 'std::bad_arg');
});

test('time: fixed-width UTC formats and exact parsing', () => {
  const { call } = harness({ now: () => 1700000000123n });
  assert.equal(call('time::now_millis'), 1700000000123n);
  assert.equal(call('time::now_unix'), 1700000000n);
  assert.equal(call('time::format_iso', 0n), '1970-01-01T00:00:00.000Z');
  assert.equal(call('time::format_iso', 1700000000123n), '2023-11-14T22:13:20.123Z');
  assert.equal(okVal(call('time::parse_iso', '2023-11-14T22:13:20.123Z')), 1700000000123n);
  assert.equal(okVal(call('time::parse_iso', '1970-01-01T01:00:00+01:00')), 0n);
  assert.equal(okVal(call('time::parse_iso', '2024-02-29')), 1709164800000n);
  assert.equal(errCode(call('time::parse_iso', '2023-02-29')), 'time::bad_format');
  assert.equal(errCode(call('time::parse_iso', 'yesterday')), 'time::bad_format');
  assert.equal(call('time::format_date', 1700000000123n), '2023-11-14');
  assert.equal(call('time::format_time', 1700000000123n), '22:13:20');
  assert.equal(call('time::format_month_name', 1700000000123n), 'Nov');
  assert.equal(call('time::weekday', 0n), 'Thursday');
  assert.equal(call('time::weekday', 1700000000123n), 'Tuesday');
  // Before the epoch the day count must round toward minus infinity, not toward
  // zero: one millisecond before 1970 is still Wednesday.
  assert.equal(call('time::weekday', -1n), 'Wednesday');
  assert.equal(call('time::weekday', -86400000n), 'Wednesday');
  assert.equal(call('time::weekday', -86400001n), 'Tuesday');
  assert.equal(call('time::diff_millis', 5000n, 2000n), 3000n);
  assert.equal(okVal(call('time::add_millis', 1000n, 500n)), 1500n);
  assert.equal(errCode(call('time::add_millis', 8640000000000000n, 1n)), 'time::out_of_range');
  assert.equal(call('time::days_between', 86400000n, 0n), 1n);
  assert.equal(call('time::days_between', -1n, 0n), -1n, 'floor, not truncation');
  assert.equal(call('time::is_leap_year', 2024n), true);
  assert.equal(call('time::is_leap_year', 1900n), false);
  assert.equal(okVal(call('time::days_in_month', 2024n, 2n)), 29n);
  assert.equal(errCode(call('time::days_in_month', 2024n, 13n)), 'time::out_of_range');
  // The range is the four-digit-year range, so every format keeps its width.
  assert.equal(call('time::format_iso', -62167219200000n), '0000-01-01T00:00:00.000Z');
  assert.equal(call('time::format_iso', 253402300799999n), '9999-12-31T23:59:59.999Z');
  assert.equal(errCode(call('time::format_iso', 253402300800000n)), 'time::out_of_range');
  assert.equal(errCode(call('time::format_iso', -62167219200001n)), 'time::out_of_range');
  // A fraction finer than a millisecond is refused rather than truncated.
  assert.equal(errCode(call('time::parse_iso', '2024-01-01T00:00:00.1234Z')), 'time::bad_format');
  assert.equal(okVal(call('time::parse_iso', '2024-01-01T00:00:00.123Z')), 1704067200123n);
});

test('json: strict parsing, exact round trips and explicit failures', () => {
  const { call } = harness();
  const parsed = okVal(call('json::parse', '{"a":1,"b":[true,null,2.5,"x"],"c":{"d":-3}}'));
  assert.equal(call('json::kind', parsed), 'object');
  assert.equal(okVal(call('json::object_len', parsed)), 3n);
  assert.deepEqual(items(okVal(call('json::object_keys', parsed))), ['a', 'b', 'c']);
  const a = call('json::get', parsed, 'a');
  assert.equal(call('json::kind', a), 'int');
  assert.equal(okVal(call('json::as_int', a)), 1n);
  const b = call('json::get', parsed, 'b');
  assert.equal(okVal(call('json::array_len', b)), 4n);
  assert.equal(call('json::kind', call('json::at', b, 0n)), 'bool');
  assert.equal(call('json::kind', call('json::at', b, 1n)), 'null');
  assert.equal(call('json::is_null', call('json::at', b, 1n)), true);
  assert.equal(okVal(call('json::as_float', call('json::at', b, 2n))), 2.5);
  assert.equal(okVal(call('json::as_string', call('json::at', b, 3n))), 'x');
  assert.equal(call('json::at', b, 9n), null);
  assert.equal(call('json::get', parsed, 'zz'), null);
  assert.equal(okVal(call('json::as_bool', call('json::bool', true))), true);
  assert.equal(errCode(call('json::as_bool', a)), 'json::wrong_type');
  assert.equal(errCode(call('json::as_int', b)), 'json::wrong_type');
  assert.equal(okVal(call('json::stringify', parsed)), '{"a":1,"b":[true,null,2.5,"x"],"c":{"d":-3}}');
  assert.match(okVal(call('json::stringify_pretty', parsed, 2n)), /\n  "a": 1/);
  // Integers and floats keep their kind across a round trip.
  const rt = okVal(call('json::parse', '2'));
  assert.equal(call('json::kind', rt), 'int');
  assert.equal(okVal(call('json::stringify', okVal(call('json::parse', '2.0')))), '2.0');
  // Rejections: everything a lenient parser would let through.
  for (const bad of ['', '{', '{"a":1,}', '[1,]', "{'a':1}", 'nul', '01', '1.', '.5', '1e', 'NaN', 'Infinity',
    '{"a":1} {"b":2}', '"unterminated', '"\\q"', '"a\nb"', '{"a":1,"a":2}', '99999999999999999999']) {
    assert.equal(errCode(call('json::parse', bad)), 'json::bad_value', `should reject ${JSON.stringify(bad)}`);
  }
  assert.equal(errCode(call('json::parse', '['.repeat(300) + ']'.repeat(300))), 'json::bad_value');
  assert.equal(errCode(call('json::stringify', 5n)), 'json::bad_value');
  assert.equal(okVal(call('json::stringify', call('json::null'))), 'null');
  assert.equal(okVal(call('json::stringify', call('json::bool', false))), 'false');
  assert.equal(okVal(call('json::stringify', call('json::int', -1n))), '-1');
  assert.equal(okVal(call('json::stringify', call('json::float', 1.5))), '1.5');
  // An integral float keeps a fractional part, but only in plain decimal form:
  // "1e+21.0" is not JSON at all, so exponent forms are written as they are.
  for (const f of [2, -0.5, 1e21, -1e21, 1e300, 1e-7, 123456789012345680000]) {
    const text = okVal(call('json::stringify', call('json::float', f)));
    assert.equal(typeof text, 'string');
    assert.deepEqual(JSON.parse(text), f, `stringify(${f}) = ${text}`);
  }
  assert.equal(okVal(call('json::stringify', call('json::float', 2))), '2.0');
  assert.equal(okVal(call('json::stringify', call('json::float', 1e21))), '1e+21');
  assert.equal(okVal(call('json::stringify', call('json::str', 'a"b\\c\n'))), '"a\\"b\\\\c\\n"');
  assert.equal(okVal(call('json::stringify', call('json::arr', vec()))), '[]');
  assert.equal(okVal(call('json::stringify', call('json::obj', vec(), vec()))), '{}');
  assert.equal(errCode(call('json::obj', vec('a', 'a'), vec(call('json::null'), call('json::null')))), 'json::bad_value');
  assert.equal(errCode(call('json::obj', vec('a'), vec())), 'json::bad_value');
  assert.equal(errCode(call('json::arr', vec(5n))), 'json::bad_value');
  assert.equal(errCode(call('json::float', Number.POSITIVE_INFINITY)), 'std::bad_arg');
  assert.equal(errCode(call('json::as_float', call('json::str', 'x'))), 'json::wrong_type');
});

test('binary: hex, base64, integers and comparisons', () => {
  const { call } = harness();
  const b = new Uint8Array([0, 1, 254, 255]);
  assert.equal(call('binary::len', b), 4n);
  assert.equal(okVal(call('binary::get', b, 2n)), 254n);
  assert.equal(errCode(call('binary::get', b, 4n)), 'std::out_of_range');
  assert.deepEqual([...okVal(call('binary::slice', b, 1n, 3n))], [1, 254]);
  assert.equal(errCode(call('binary::slice', b, 3n, 1n)), 'std::out_of_range');
  assert.deepEqual([...call('binary::concat', new Uint8Array([1]), new Uint8Array([2, 3]))], [1, 2, 3]);
  assert.deepEqual([...call('binary::repeat', new Uint8Array([1, 2]), 2n)], [1, 2, 1, 2]);
  assert.deepEqual([...call('binary::zero', 3n)], [0, 0, 0]);
  assert.deepEqual([...call('binary::copy', b)], [0, 1, 254, 255]);
  assert.equal(call('binary::hex_encode', b), '0001feff');
  assert.deepEqual([...okVal(call('binary::hex_decode', '00 01 FE ff'))], [0, 1, 254, 255]);
  assert.equal(errCode(call('binary::hex_decode', 'abc')), 'binary::bad_hex');
  assert.equal(errCode(call('binary::hex_decode', 'zz')), 'binary::bad_hex');
  for (const n of [0, 1, 2, 3, 4, 5, 30]) {
    const buf = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 0xff);
    const b64 = call('binary::base64_encode', buf);
    assert.equal(b64, Buffer.from(buf).toString('base64'), `base64 ${n}`);
    assert.deepEqual([...okVal(call('binary::base64_decode', b64))], [...buf], `base64 decode ${n}`);
  }
  assert.equal(errCode(call('binary::base64_decode', 'a')), 'binary::bad_base64');
  assert.equal(errCode(call('binary::base64_decode', 'ab=c')), 'binary::bad_base64');
  assert.equal(errCode(call('binary::base64_decode', '!!!!')), 'binary::bad_base64');
  assert.deepEqual([...okVal(call('binary::xor', new Uint8Array([0b1010]), new Uint8Array([0b0110])))], [0b1100]);
  assert.equal(errCode(call('binary::xor', new Uint8Array(1), new Uint8Array(2))), 'binary::length');
  assert.equal(call('binary::compare', new Uint8Array([1, 2]), new Uint8Array([1, 3])), -1n);
  assert.equal(call('binary::compare', new Uint8Array([1]), new Uint8Array([1, 0])), -1n);
  assert.equal(call('binary::compare', new Uint8Array([1]), new Uint8Array([1])), 0n);
  assert.equal(call('binary::equal_ct', new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(call('binary::equal_ct', new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(call('binary::equal_ct', new Uint8Array([1]), new Uint8Array([1, 2])), false);
  assert.deepEqual([...call('binary::u32_be', 0x01020304n)], [1, 2, 3, 4]);
  assert.equal(okVal(call('binary::u32_from_be', new Uint8Array([1, 2, 3, 4]))), 0x01020304n);
  assert.equal(errCode(call('binary::u32_from_be', new Uint8Array([1]))), 'binary::length');
  assert.equal(errCode(call('binary::u32_be', -1n)), 'std::range');
  assert.deepEqual([...call('binary::u64_be', 1n)], [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(okVal(call('binary::u64_from_be', new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]))), 1n);
  assert.equal(errCode(call('binary::u64_from_be', new Uint8Array(9))), 'binary::length');
  // The full uint64 range round-trips: both ends of the unsigned range, not just
  // the half that happens to fit in int64.
  const be = (v) => { const o = []; for (let i = 7; i >= 0; i--) o.push(Number((v >> BigInt(8 * i)) & 0xffn)); return o; };
  for (const v of [0n, 2n ** 63n, 2n ** 64n - 1n]) {
    assert.deepEqual([...call('binary::u64_be', v)], be(v), `u64_be ${v}`);
    assert.equal(okVal(call('binary::u64_from_be', call('binary::u64_be', v))), v, `u64 round trip ${v}`);
  }
  assert.equal(errCode(call('binary::u64_be', 2n ** 64n)), 'std::range');
  assert.equal(errCode(call('binary::u64_be', -1n)), 'std::range');
  // UTF-8 is strict: an invalid sequence is an error, not U+FFFD.
  assert.deepEqual([...call('binary::from_utf8', 'é')], [0xc3, 0xa9]);
  assert.equal(okVal(call('binary::to_utf8', new Uint8Array([0xc3, 0xa9]))), 'é');
  assert.equal(errCode(call('binary::to_utf8', new Uint8Array([0xff]))), 'binary::bad_utf8');
  // The same rule in the other direction: an unpaired surrogate has no UTF-8
  // encoding, and TextEncoder would silently write U+FFFD instead.
  assert.equal(errCode(call('binary::from_utf8', '\ud800')), 'binary::bad_utf8');
  assert.equal(errCode(call('binary::from_utf8', 'a\udc00b')), 'binary::bad_utf8');
  assert.deepEqual([...call('binary::from_utf8', '\ud83d\ude00')], [0xf0, 0x9f, 0x98, 0x80]);
  // A base64 encoding with non-zero padding bits is not canonical: several texts
  // would decode to the same bytes, so it is refused rather than normalised.
  assert.equal(errCode(call('binary::base64_decode', 'AB==')), 'binary::bad_base64');
  assert.equal(errCode(call('binary::base64_decode', 'AAB=')), 'binary::bad_base64');
  assert.deepEqual([...okVal(call('binary::base64_decode', 'AA=='))], [0]);
});

test('testing helpers report failures as Err and require() as a language trap', () => {
  const { call } = harness();
  assert.equal(okVal(call('testing::eq_int', 2n, 2n, 'same')), undefined);
  assert.equal(errCode(call('testing::eq_int', 2n, 3n, 'different')), 'test::failed');
  assert.match(call('testing::describe', call('testing::eq_int', 2n, 3n, 'different')), /expected 3n?, found 2n?/);
  assert.equal(call('testing::describe', call('testing::eq_int', 1n, 1n, 'x')), 'ok');
  assert.equal(call('testing::passed', call('testing::eq_int', 1n, 1n, 'x')), true);
  assert.equal(call('testing::passed', call('testing::eq_int', 1n, 2n, 'x')), false);
  assert.equal(okVal(call('testing::eq_string', 'a', 'a', 'x')), undefined);
  assert.equal(errCode(call('testing::eq_string', 'a', 'b', 'x')), 'test::failed');
  assert.equal(okVal(call('testing::eq_bool', true, true, 'x')), undefined);
  assert.equal(errCode(call('testing::eq_bool', true, false, 'x')), 'test::failed');
  assert.equal(okVal(call('testing::eq_bytes', new Uint8Array([1]), new Uint8Array([1]), 'x')), undefined);
  assert.equal(errCode(call('testing::eq_bytes', new Uint8Array([1]), new Uint8Array([2]), 'x')), 'test::failed');
  assert.equal(okVal(call('testing::eq_decimal', decFromText('1.0'), decFromText('1'), 'x')), undefined);
  assert.equal(okVal(call('testing::eq', { $vec: [1n] }, { $vec: [1n] }, 'x')), undefined);
  assert.equal(errCode(call('testing::check', false, 'cond')), 'test::failed');
  assert.equal(okVal(call('testing::check', true, 'cond')), undefined);
  assert.equal(errCode(call('testing::fail', 'nope')), 'test::failed');
  assert.equal(call('testing::require', call('testing::eq_int', 1n, 1n, 'x'), 'x'), undefined);
  assert.throws(() => call('testing::require', call('testing::eq_int', 1n, 2n, 'x'), 'x'), (e) => e instanceof Trap && /test::failed/.test(e.message));
  assert.equal(decToText(decFromText('1.0')), '1.0');
});

// Every function in core, math, string and collections: normal input and bad input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../std/registry.js';
import { dec, decFromText, decToText } from '../std/values.js';

const reg = createRegistry({ out: () => {}, err: () => {}, readStdin: () => null });
const call = (name, ...args) => reg.call(name, args);
const okVal = (r) => {
  assert.ok(r && r.$e === 'Result', 'expected a Result');
  assert.equal(r.tag, 'Ok', r.tag === 'Err' ? r.vals[0].f.code + ': ' + r.vals[0].f.message : 'not Ok');
  return r.vals[0];
};
const errCode = (r) => {
  assert.ok(r && r.$e === 'Result', 'expected a Result');
  assert.equal(r.tag, 'Err', 'expected Err');
  return r.vals[0].f.code;
};
const vec = (...items) => ({ $vec: items });
const items = (v) => v.$vec;
const d = (s) => decFromText(s);
const ds = (v) => decToText(v);

test('math: sign, magnitude and comparison', () => {
  assert.equal(okVal(call('math::abs_int', -7n)), 7n);
  assert.equal(okVal(call('math::abs_int', 7n)), 7n);
  assert.equal(errCode(call('math::abs_int', -(2n ** 63n))), 'std::overflow');
  assert.equal(errCode(call('math::abs_int', 1.5)), 'std::bad_arg');
  assert.equal(call('math::abs_float', -2.5), 2.5);
  assert.equal(errCode(call('math::abs_float', Number.NaN)), 'std::bad_arg');
  assert.equal(ds(call('math::abs_decimal', d('-1.25'))), '1.25');
  assert.equal(call('math::sign_int', -3n), -1n);
  assert.equal(call('math::sign_int', 0n), 0n);
  assert.equal(call('math::sign_decimal', d('0.00')), 0n);
  assert.equal(call('math::min_int', 3n, -2n), -2n);
  assert.equal(call('math::max_int', 3n, -2n), 3n);
  assert.equal(call('math::min_float', 1.5, -2.5), -2.5);
  assert.equal(call('math::max_float', 1.5, -2.5), 1.5);
  assert.equal(ds(call('math::min_decimal', d('1.50'), d('1.5'))), '1.50');
  assert.equal(ds(call('math::max_decimal', d('1.5'), d('1.50'))), '1.5');
  assert.equal(okVal(call('math::clamp_int', 15n, 0n, 10n)), 10n);
  assert.equal(okVal(call('math::clamp_int', -5n, 0n, 10n)), 0n);
  assert.equal(errCode(call('math::clamp_int', 1n, 10n, 0n)), 'std::bad_arg');
});

test('math: powers, parity, gcd and lcm are checked', () => {
  assert.equal(okVal(call('math::pow_int', 2n, 10n)), 1024n);
  assert.equal(okVal(call('math::pow_int', 0n, 0n)), 1n);
  assert.equal(okVal(call('math::pow_int', -1n, 101n)), -1n);
  assert.equal(errCode(call('math::pow_int', 2n, 63n)), 'std::overflow');
  assert.equal(errCode(call('math::pow_int', 2n, 1000n)), 'std::overflow');
  assert.equal(call('math::pow_float', 2.0, 0.5), Math.SQRT2);
  assert.equal(errCode(call('math::pow_float', 1e300, 2.0)), 'std::range');
  assert.equal(call('math::sqrt_float', 9.0), 3);
  assert.equal(errCode(call('math::sqrt_float', -1.0)), 'std::bad_arg');
  assert.equal(call('math::is_even', 4n), true);
  assert.equal(call('math::is_odd', 4n), false);
  assert.equal(call('math::is_odd', -3n), true);
  assert.equal(okVal(call('math::gcd', 12n, 18n)), 6n);
  assert.equal(okVal(call('math::gcd', -12n, 18n)), 6n);
  assert.equal(okVal(call('math::gcd', 0n, 0n)), 0n);
  // int64 min has no int64 magnitude, but a divisor that fits is still a divisor.
  assert.equal(okVal(call('math::gcd', -(2n ** 63n), 2n)), 2n);
  assert.equal(errCode(call('math::gcd', -(2n ** 63n), 0n)), 'std::overflow', 'gcd is 2^63, which has no int64 spelling');
  assert.equal(errCode(call('math::gcd', -(2n ** 63n), -(2n ** 63n))), 'std::overflow');
  assert.equal(okVal(call('math::lcm', 4n, 6n)), 12n);
  assert.equal(okVal(call('math::lcm', -6n, 4n)), 12n);
  assert.equal(okVal(call('math::lcm', 0n, 5n)), 0n);
  assert.equal(errCode(call('math::lcm', -(2n ** 63n), 1n)), 'std::overflow');
  assert.equal(errCode(call('math::lcm', 2n ** 62n, 3n)), 'std::overflow');
});

test('math: division modes differ exactly where they should', () => {
  const cases = [
    // a, b, floor, ceil, trunc, euclid, rem_trunc, rem_euclid
    [7n, 2n, 3n, 4n, 3n, 3n, 1n, 1n],
    [-7n, 2n, -4n, -3n, -3n, -4n, -1n, 1n],
    [7n, -2n, -4n, -3n, -3n, -3n, 1n, 1n],
    [-7n, -2n, 3n, 4n, 3n, 4n, -1n, 1n],
    [6n, 3n, 2n, 2n, 2n, 2n, 0n, 0n],
  ];
  for (const [a, b, floor, ceil, trunc, euclid, rt, re] of cases) {
    assert.equal(okVal(call('math::div_floor', a, b)), floor, `floor ${a}/${b}`);
    assert.equal(okVal(call('math::div_ceil', a, b)), ceil, `ceil ${a}/${b}`);
    assert.equal(okVal(call('math::div_trunc', a, b)), trunc, `trunc ${a}/${b}`);
    assert.equal(okVal(call('math::div_euclid', a, b)), euclid, `euclid ${a}/${b}`);
    assert.equal(okVal(call('math::rem_trunc', a, b)), rt, `rem ${a}/${b}`);
    assert.equal(okVal(call('math::rem_euclid', a, b)), re, `rem_euclid ${a}/${b}`);
  }
  assert.deepEqual(okVal(call('math::div_rem', -7n, 2n)).$t, [-3n, -1n]);
  for (const f of ['math::div_floor', 'math::rem_trunc', 'math::div_euclid']) {
    assert.equal(errCode(call(f, 1n, 0n)), 'std::div_zero', f);
  }
});

test('math: rounding modes and decimal helpers', () => {
  assert.equal(ds(okVal(call('math::round_dec', d('2.5'), 0n, 'half_even'))), '2');
  assert.equal(ds(okVal(call('math::round_dec', d('3.5'), 0n, 'half_even'))), '4');
  assert.equal(ds(okVal(call('math::round_dec', d('-2.5'), 0n, 'half_even'))), '-2');
  assert.equal(ds(okVal(call('math::round_dec', d('1.005'), 2n, 'half_up'))), '1.01');
  assert.equal(ds(okVal(call('math::round_dec', d('1.005'), 2n, 'down'))), '1.00');
  assert.equal(errCode(call('math::round_dec', d('1'), 0n, 'nearest')), 'std::bad_rounding_mode');
  assert.equal(errCode(call('math::round_dec', 1n, 0n, 'down')), 'std::bad_arg');
  assert.equal(ds(okVal(call('math::trunc_dec', d('-3.99')))), '-3');
  assert.deepEqual(items(call('math::rounding_modes')), ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even']);
  assert.equal(ds(okVal(call('math::decimal_parse', '-0.5'))), '-0.5');
  assert.equal(errCode(call('math::decimal_parse', '1e3')), 'std::bad_decimal');
  assert.equal(call('math::decimal_format', d('12.30')), '12.30');
  assert.equal(call('math::decimal_scale', d('12.30')), 2n);
  assert.equal(call('math::decimal_compare', d('1.5'), d('1.50')), 0n);
  assert.equal(call('math::decimal_compare', d('1.5'), d('1.6')), -1n);
  assert.equal(call('math::decimal_is_zero', d('0.000')), true);
  assert.equal(call('math::decimal_is_negative', d('-0.001')), true);
  assert.equal(ds(okVal(call('math::decimal_rescale', d('1.005'), 2n, 'half_even'))), '1.00');
  assert.equal(ds(call('math::decimal_add', d('0.10'), d('0.20'))), '0.30');
  assert.equal(ds(call('math::decimal_sub', d('0.30'), d('0.10'))), '0.20');
  assert.equal(ds(call('math::decimal_mul', d('1.10'), d('2.5'))), '2.750');
  assert.equal(ds(okVal(call('math::decimal_div', d('1'), d('3'), 4n, 'half_up'))), '0.3333');
  assert.equal(ds(okVal(call('math::decimal_div', d('1'), d('8'), 2n, 'half_even'))), '0.12');
  assert.equal(errCode(call('math::decimal_div', d('1'), d('0'), 2n, 'half_up')), 'std::div_zero');
  assert.equal(ds(call('math::decimal_abs_diff', d('1.5'), d('4'))), '2.5');
});

test('string: splitting, joining and searching', () => {
  assert.deepEqual(items(call('string::split', 'a,b,,c', ',')), ['a', 'b', '', 'c']);
  assert.deepEqual(items(call('string::split', 'héllo', '')), ['h', 'é', 'l', 'l', 'o']);
  assert.equal(call('string::join', vec('a', 'b'), '-'), 'a-b');
  assert.equal(errCode(call('string::join', vec('a', 1n), '-')), 'std::bad_arg');
  assert.equal(call('string::find', 'banana', 'na'), 2n);
  assert.equal(call('string::find', 'banana', 'zz'), null);
  assert.equal(call('string::rfind', 'banana', 'na'), 4n);
  assert.equal(call('string::find', 'héllo', 'llo'), 2n, 'code-point index, not UTF-16 units');
  assert.equal(call('string::contains', 'banana', 'nan'), true);
  assert.equal(call('string::starts_with', 'banana', 'ban'), true);
  assert.equal(call('string::ends_with', 'banana', 'ana'), true);
  assert.equal(call('string::count', 'banana', 'na'), 2n);
  assert.equal(call('string::count', 'aaa', ''), 4n);
  // Matches do not overlap, so "aaaa" holds two "aa", not three.
  assert.equal(call('string::count', 'aaaa', 'aa'), 2n);
});

test('string: trimming, case, replace and padding', () => {
  assert.equal(call('string::trim', '  x  '), 'x');
  assert.equal(call('string::trim_start', '  x  '), 'x  ');
  assert.equal(call('string::trim_end', '  x  '), '  x');
  assert.equal(call('string::replace', 'a-b-c', '-', '+'), 'a+b-c');
  assert.equal(call('string::replace_all', 'a-b-c', '-', '+'), 'a+b+c');
  // The replacement is literal text, not a substitution pattern: $& and $$ mean
  // themselves in both functions.
  assert.equal(call('string::replace', 'a-b', '-', '$&'), 'a$&b');
  assert.equal(call('string::replace_all', 'a-b', '-', '$&'), 'a$&b');
  assert.equal(call('string::replace', 'a-b', '-', '$$'), 'a$$b');
  assert.equal(call('string::replace_all', 'a-b', '-', '$$'), 'a$$b');
  assert.equal(errCode(call('string::replace', 'abc', '', 'x')), 'std::bad_arg');
  assert.equal(call('string::to_upper', 'straße'), 'STRASSE');
  assert.equal(call('string::to_lower', 'ÄB'), 'äb');
  assert.equal(call('string::repeat', 'ab', 3n), 'ababab');
  assert.equal(errCode(call('string::repeat', 'ab', 1000000n)), 'std::out_of_range');
  assert.equal(call('string::pad_left', '7', 3n, '0'), '007');
  assert.equal(call('string::pad_right', '7', 3n, '.'), '7..');
  assert.equal(call('string::pad_left', 'toolong', 2n, '0'), 'toolong');
  assert.equal(errCode(call('string::pad_left', '7', 3n, 'ab')), 'std::bad_arg');
});

test('string: code-point length, slicing and parsing', () => {
  assert.equal(call('string::char_len', 'héllo'), 5n);
  assert.equal(call('string::byte_len', 'héllo'), 6n);
  assert.equal(call('string::char_len', '🙂'), 1n);
  assert.equal(call('string::byte_len', '🙂'), 4n);
  assert.deepEqual(items(call('string::chars', 'a🙂b')), ['a', '🙂', 'b']);
  assert.equal(call('string::reverse', 'ab🙂'), '🙂ba');
  assert.equal(okVal(call('string::slice', 'héllo', 1n, 3n)), 'él');
  assert.equal(errCode(call('string::slice', 'abc', 2n, 1n)), 'std::out_of_range');
  assert.equal(errCode(call('string::slice', 'abc', 0n, 4n)), 'std::out_of_range');
  assert.equal(okVal(call('string::slice', 'abc', 3n, 3n)), '');
  assert.equal(okVal(call('string::parse_int', ' -42 ')), -42n);
  assert.equal(errCode(call('string::parse_int', '4.2')), 'std::bad_number');
  assert.equal(errCode(call('string::parse_int', '99999999999999999999')), 'std::overflow');
  assert.equal(okVal(call('string::parse_float', '1.5e3')), 1500);
  assert.equal(errCode(call('string::parse_float', 'NaN')), 'std::bad_number');
  assert.equal(call('string::format_int', -42n, 5n), '-0042');
  assert.equal(call('string::compare', 'a', 'b'), -1n);
  assert.equal(call('string::is_empty', ''), true);
  assert.deepEqual(items(call('string::lines', 'a\nb\n')), ['a', 'b']);
  assert.deepEqual(items(call('string::lines', '')), []);
});

test('collections: Vec helpers never mutate their argument', () => {
  const v = vec(3n, 1n, 2n, 1n);
  assert.equal(call('collections::len', v), 4n);
  assert.equal(call('collections::is_empty', v), false);
  assert.equal(okVal(call('collections::get', v, 1n)), 1n);
  assert.equal(errCode(call('collections::get', v, 4n)), 'std::out_of_range');
  assert.deepEqual(items(okVal(call('collections::slice', v, 1n, 3n))), [1n, 2n]);
  assert.equal(errCode(call('collections::slice', v, 3n, 1n)), 'std::out_of_range');
  assert.deepEqual(items(call('collections::concat', vec(1n), vec(2n))), [1n, 2n]);
  assert.deepEqual(items(call('collections::reverse', v)), [1n, 2n, 1n, 3n]);
  assert.deepEqual(items(v), [3n, 1n, 2n, 1n], 'the argument must be untouched');
  assert.deepEqual(items(call('collections::sort_int', v)), [1n, 1n, 2n, 3n]);
  assert.deepEqual(items(call('collections::unique_int', v)), [1n, 2n, 3n]);
  assert.deepEqual(items(call('collections::sort_string', vec('b', 'a', 'B'))), ['B', 'a', 'b']);
  assert.deepEqual(items(call('collections::unique_string', vec('b', 'a', 'b'))), ['a', 'b']);
  assert.deepEqual(items(call('collections::sort_decimal', vec(d('1.10'), d('1.9'), d('-1')))), [d('-1'), d('1.10'), d('1.9')]);
  assert.equal(call('collections::contains_int', v, 2n), true);
  assert.equal(call('collections::contains_int', v, 9n), false);
  assert.equal(call('collections::contains_string', vec('a'), 'a'), true);
  assert.equal(call('collections::index_of_int', v, 1n), 1n);
  assert.equal(call('collections::index_of_int', v, 9n), null);
  assert.equal(call('collections::index_of_string', vec('a', 'b'), 'b'), 1n);
  assert.equal(okVal(call('collections::sum_int', v)), 7n);
  assert.equal(errCode(call('collections::sum_int', vec(2n ** 62n, 2n ** 62n, 2n ** 62n))), 'std::overflow');
  assert.equal(call('collections::min_int', v), 1n);
  assert.equal(call('collections::max_int', v), 3n);
  assert.equal(call('collections::min_int', vec()), null);
  assert.equal(call('collections::count_int', v, 1n), 2n);
  assert.equal(errCode(call('collections::sort_int', vec('a'))), 'std::bad_arg');
  assert.equal(errCode(call('collections::len', 5n)), 'std::bad_arg');
});

test('collections: Map is ordered, persistent and binary-searched', () => {
  let m = call('collections::map_new');
  assert.equal(call('collections::map_len', m), 0n);
  assert.equal(call('collections::map_get', m, 'a'), null);
  m = call('collections::map_set', m, 'b', 2n);
  m = call('collections::map_set', m, 'a', 1n);
  m = call('collections::map_set', m, 'c', 3n);
  assert.deepEqual(items(call('collections::map_keys', m)), ['a', 'b', 'c']);
  assert.deepEqual(items(call('collections::map_values', m)), [1n, 2n, 3n]);
  assert.equal(call('collections::map_len', m), 3n);
  assert.equal(call('collections::map_get', m, 'b'), 2n);
  assert.equal(call('collections::map_has', m, 'z'), false);
  // Overwriting keeps the length and the order.
  const m2 = call('collections::map_set', m, 'b', 20n);
  assert.equal(call('collections::map_len', m2), 3n);
  assert.equal(call('collections::map_get', m2, 'b'), 20n);
  assert.equal(call('collections::map_get', m, 'b'), 2n, 'the original map must be untouched');
  assert.deepEqual(items(call('collections::map_keys', call('collections::map_remove', m, 'b'))), ['a', 'c']);
  assert.equal(call('collections::map_len', call('collections::map_remove', m, 'zz')), 3n);
  assert.deepEqual(items(call('collections::map_pairs', m)).map((p) => p.$t), [['a', 1n], ['b', 2n], ['c', 3n]]);
  const merged = call('collections::map_merge', m, call('collections::map_set', call('collections::map_new'), 'b', 9n));
  assert.equal(call('collections::map_get', merged, 'b'), 9n);
  assert.equal(errCode(call('collections::map_set', m, 1n, 1n)), 'std::bad_arg');
  assert.equal(errCode(call('collections::map_get', { $s: 'Map', f: { keys: vec('a'), values: vec() } }, 'a')), 'std::corrupt_value');
});

test('collections: StrSet behaves like a sorted set', () => {
  let s = call('collections::set_new');
  assert.equal(call('collections::set_len', s), 0n);
  s = call('collections::set_add', s, 'b');
  s = call('collections::set_add', s, 'a');
  s = call('collections::set_add', s, 'b');
  assert.deepEqual(items(call('collections::set_items', s)), ['a', 'b']);
  assert.equal(call('collections::set_len', s), 2n);
  assert.equal(call('collections::set_has', s, 'a'), true);
  assert.equal(call('collections::set_has', s, 'z'), false);
  assert.deepEqual(items(call('collections::set_items', call('collections::set_remove', s, 'a'))), ['b']);
  const t = call('collections::set_add', call('collections::set_new'), 'c');
  assert.deepEqual(items(call('collections::set_items', call('collections::set_union', s, t))), ['a', 'b', 'c']);
  assert.deepEqual(items(call('collections::set_items', call('collections::set_intersect', s, t))), []);
  assert.deepEqual(items(call('collections::set_items', call('collections::set_difference', s, t))), ['a', 'b']);
  assert.equal(call('collections::set_is_subset', t, s), false);
  assert.equal(call('collections::set_is_subset', call('collections::set_new'), s), true);
  assert.equal(errCode(call('collections::set_add', s, 1n)), 'std::bad_arg');
});

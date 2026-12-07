// The registry contract, the Result shape, decimals and rounding.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRegistry, MODULES, implTable } from '../std/registry.js';
import { SIGNATURES, STD_TYPES } from '../std/signatures.js';
import { PRELUDE } from '../std/prelude.js';
import {
  dec, decFromText, decToText, decAlign, roundDiv, decRescale, ROUNDING_MODES,
  typeName, cloneValue, deepEqual, safe, err, ok, isOk, isErr,
} from '../std/values.js';

const desc = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? `${x}n` : x));
const registry = (opts = {}) => createRegistry({ out: () => {}, err: () => {}, readStdin: () => null, ...opts });
const reg = registry();
const call = (name, ...args) => reg.call(name, args);
const okVal = (r) => {
  assert.ok(r && r.$e === 'Result', `expected a Result, got ${desc(r)}`);
  assert.equal(r.tag, 'Ok', `expected Ok, got ${r.vals[0] && r.vals[0].f ? r.vals[0].f.message : desc(r)}`);
  return r.vals[0];
};
const errCode = (r) => {
  assert.ok(r && r.$e === 'Result', `expected a Result, got ${desc(r)}`);
  assert.equal(r.tag, 'Err', 'expected Err');
  return r.vals[0].f.code;
};

test('MODULES lists every module file and each one registers functions', () => {
  // wasm.js is the native-rendering surface (docs/WASM.md), counted apart from the std modules.
  const stdModules = MODULES.filter((m) => m !== './wasm.js');
  assert.equal(stdModules.length, 21);
  for (const spec of MODULES) assert.match(spec, /^\.\/[a-z]+\.js$/);
  const names = reg.names().filter((n) => !n.startsWith('wasm::') && !n.includes('::_'));
  // The names the library keeps for itself: a leading underscore is the marker, so an internal
  // function is registered (the checker needs its signature) but is out of the public count and
  // out of the doc's tally. Held to exactly this list, so one cannot appear unnoticed: a new
  // internal name has to be written here, next to its reason.
  //   net::_fetch_raw   the transport behind compiler/stdruu/http.ruu: the raw reply as bytes.
  assert.deepEqual(reg.names().filter((n) => n.includes('::_')), ['net::_fetch_raw'], 'the internal names');
  // The exact count docs/STDLIB.md states. A range would let a module quietly
  // lose half its functions and still pass. The doc and this line move together:
  // fs::read_range was the 318th, img::blit the 319th, img::blit_row the 320th (img::blit_row_scaled
  // is the 321st), and the doc's per-module tally says fs 19 and img 8. Then float:: (38),
  // path:: (9) and rand:: (6) took it to 374. The 17 float:: transcendentals then moved to the
  // plain-Ruu module fmath, so float:: is 21 and the total is 365; the doc's tally says
  // float 21, path 9, rand 6. net::http_get_ms, net::http_post_ms and net::https_get_ms took it to
  // 377 (fs::temp_dir, temp_file, temp_cleanup, entry_kind and read_link took it from 372); the doc's tally says net 17. http:: is a plain-Ruu module (compiler/stdruu/http.ruu), so
  // it adds no native; its one native, net::_fetch_raw, is internal and counted apart above.
  // +4 in build 53: os::cwd, os::home_dir, os::cpu_count and os::monotonic_ms (tests/os_platform.test.js).
  assert.equal(names.length, 377, `expected the 377 documented functions, got ${names.length}`);
  // The rule, read out of the doc rather than kept here: every module docs/STDLIB.md's tally
  // names must register functions under its own prefix, and the per-module numbers it gives must
  // add up to the total this file pins. A module added to the library without a line in the doc,
  // or a doc that drifts from the registry, fails here; the hand list below stays as the shorter
  // check that these particular names are spelled the way the doc spells them.
  const doc = readFileSync(new URL('../docs/STDLIB.md', import.meta.url), 'utf8');
  const tally = /(\d+) functions in total across (\d+) modules \(([^)]+)\)/.exec(doc);
  assert.ok(tally, 'docs/STDLIB.md must state the tally');
  const per = tally[3].split(',').map((x) => x.trim().split(/\s+/));
  assert.equal(Number(tally[1]), names.length, 'the doc\'s total');
  assert.equal(Number(tally[2]), per.length, 'the doc\'s module count');
  assert.equal(per.reduce((a, [, n]) => a + Number(n), 0), names.length, 'the doc\'s per-module counts');
  for (const [mod] of per) {
    assert.ok(names.some((n) => n.startsWith(`${mod}::`)), `docs/STDLIB.md names ${mod}, but nothing registers ${mod}::`);
  }
  for (const prefix of ['core::', 'collections::', 'math::', 'string::', 'io::', 'fs::', 'time::', 'json::', 'binary::', 'testing::', 'img::', 'text::', 'sql::', 'process::', 'ffi::', 'float::', 'path::', 'rand::', 'os::']) {
    assert.ok(names.some((n) => n.startsWith(prefix)), `no functions registered for ${prefix}`);
  }
  assert.equal(new Set(names).size, names.length, 'names must be unique');
});

test('define rejects malformed registrations instead of accepting them', () => {
  const r = registry();
  assert.throws(() => r.define('nocolons', 1, () => {}), TypeError);
  assert.throws(() => r.define('x::y', -1, () => {}), TypeError);
  assert.throws(() => r.define('x::y', 1, 5), TypeError);
  r.define('x::y', 1, () => 1);
  assert.throws(() => r.define('x::y', 1, () => 1), /duplicate/);
});

test('call reports a wrong argument count as an Err, not a host error', () => {
  assert.equal(errCode(call('math::abs_int')), 'std::arity');
  assert.equal(errCode(call('math::abs_int', 1n, 2n)), 'std::arity');
  assert.equal(errCode(call('nope::nope', 1n)), 'std::unknown');
});

test('every registered function has a signature, and every signature is registered', () => {
  const registered = new Set(reg.names());
  const declared = new Set(Object.keys(SIGNATURES));
  const missing = [...registered].filter((n) => !declared.has(n));
  const extra = [...declared].filter((n) => !registered.has(n));
  assert.deepEqual(missing, [], 'functions without a signature');
  assert.deepEqual(extra, [], 'signatures without a function');
  for (const [name, sig] of Object.entries(SIGNATURES)) {
    assert.equal(sig.params.length, reg.arity(name), `${name}: signature and arity disagree`);
    assert.ok(STD_TYPES[name], `${name}: no compiler type`);
  }
});

test('the prelude declares exactly the types the signatures use', () => {
  for (const name of ['StdError', 'Result', 'JsonValue', 'JsonArray', 'JsonObject', 'Map', 'StrSet']) {
    assert.match(PRELUDE, new RegExp(`(struct|enum) ${name}\\b`), `prelude is missing ${name}`);
  }
  assert.match(PRELUDE, /enum Result<T> \{ Ok\(T\), Err\(StdError\) \}/);
});

test('Result helpers keep the value or the error, and never lose the code', () => {
  assert.equal(okVal(call('core::ok', 7n)), 7n);
  assert.equal(call('core::is_ok', call('core::ok', 1n)), true);
  assert.equal(call('core::is_err', call('core::ok', 1n)), false);
  const e = call('core::err', 'my::code', 'it went wrong');
  assert.equal(call('core::is_err', e), true);
  assert.equal(call('core::error_code', e), 'my::code');
  assert.equal(call('core::error_message', e), 'it went wrong');
  assert.equal(call('core::error_code', call('core::ok', 1n)), '');
  assert.equal(call('core::unwrap_or', e, 42n), 42n);
  assert.equal(call('core::unwrap_or', call('core::ok', 1n), 42n), 1n);
  assert.equal(errCode(call('core::is_ok', 5n)), 'std::bad_arg');
});

test('type_name and clone follow the interpreter value shapes', () => {
  assert.equal(call('core::type_name', 1n), 'int');
  assert.equal(call('core::type_name', 1.5), 'float');
  assert.equal(call('core::type_name', 'x'), 'string');
  assert.equal(call('core::type_name', true), 'bool');
  assert.equal(call('core::type_name', null), 'none');
  assert.equal(call('core::type_name', undefined), 'unit');
  assert.equal(call('core::type_name', new Uint8Array(1)), 'bytes');
  assert.equal(call('core::type_name', dec(100n, 2)), 'decimal');
  assert.equal(call('core::type_name', dec(100n, 2, true)), 'money');
  assert.equal(call('core::type_name', { $vec: [] }), 'vec');
  assert.equal(call('core::type_name', { $s: 'P', f: {} }), 'struct:P');
  assert.equal(call('core::type_name', { $e: 'E', tag: 'A', vals: [] }), 'enum:E');

  const original = { $s: 'P', f: { n: 1n, inner: { $vec: [1n, 2n] } } };
  const copy = call('core::clone', original);
  assert.deepEqual(copy, original);
  assert.notEqual(copy, original);
  copy.f.inner.$vec.push(3n);
  assert.equal(original.f.inner.$vec.length, 2, 'clone must not share structure');
  // A secret is never duplicated implicitly.
  const s = { $secret: new Uint8Array([1]) };
  assert.equal(call('core::clone', s), s);
});

test('core::equal is structural and refuses to compare secrets', () => {
  assert.equal(call('core::equal', dec(100n, 2), dec(1n, 0)), true, '1.00 == 1');
  assert.equal(call('core::equal', { $vec: [1n, 2n] }, { $vec: [1n, 2n] }), true);
  assert.equal(call('core::equal', { $vec: [1n, 2n] }, { $vec: [1n, 3n] }), false);
  assert.equal(call('core::equal', { $secret: new Uint8Array([1]) }, { $secret: new Uint8Array([1]) }), false);
  assert.equal(deepEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
});

test('core conversions are checked, not silent', () => {
  assert.equal(okVal(call('core::to_int', 3n)), 3n);
  assert.equal(okVal(call('core::to_int', 3.9)), 3n);
  assert.equal(okVal(call('core::to_int', dec(399n, 2))), 3n);
  assert.equal(errCode(call('core::to_int', '12')), 'std::bad_arg');
  assert.equal(errCode(call('core::to_int', 1e30)), 'std::overflow');
  assert.equal(okVal(call('core::to_float', 3n)), 3);
  assert.equal(okVal(call('core::to_float', dec(150n, 2))), 1.5);
  assert.equal(errCode(call('core::to_float', 'x')), 'std::bad_arg');
  assert.equal(okVal(call('core::to_bool', true)), true);
  assert.equal(errCode(call('core::to_bool', 1n)), 'std::bad_arg');
  assert.equal(call('core::is_none', null), true);
  assert.equal(call('core::is_none', 0n), false);
  assert.equal(call('core::or_else', null, 5n), 5n);
  assert.equal(call('core::or_else', 1n, 5n), 1n);
});

test('decimal text round-trips and rejects anything ambiguous', () => {
  assert.equal(decToText(decFromText('19.99')), '19.99');
  assert.equal(decToText(decFromText('-0.50')), '-0.50');
  assert.equal(decToText(decFromText('+7')), '7');
  assert.equal(decToText(decFromText('.5')), '0.5');
  assert.equal(decFromText('1.50').s, 2);
  assert.equal(decToText(dec(5n, 2)), '0.05');
  assert.equal(decToText(dec(-5n, 0)), '-5');
  for (const bad of ['', '1e5', '1,000', 'abc', '1.2.3', '--1', ' 1 2 ']) {
    assert.throws(() => decFromText(bad), /not a decimal/, `should reject ${JSON.stringify(bad)}`);
  }
  assert.throws(() => decFromText('0.' + '1'.repeat(40)), /38/);
  assert.deepEqual(decAlign(dec(1n, 0), dec(250n, 2)), [100n, 250n, 2]);
});

test('rounding modes agree with their definitions at every boundary', () => {
  const cases = [
    // n, d, down, up, floor, ceil, half_up, half_down, half_even
    [7n, 2n, 3n, 4n, 3n, 4n, 4n, 3n, 4n],   // 3.5
    [5n, 2n, 2n, 3n, 2n, 3n, 3n, 2n, 2n],   // 2.5 -> half_even 2
    [3n, 2n, 1n, 2n, 1n, 2n, 2n, 1n, 2n],   // 1.5 -> half_even 2
    [-7n, 2n, -3n, -4n, -4n, -3n, -4n, -3n, -4n], // -3.5
    [-5n, 2n, -2n, -3n, -3n, -2n, -3n, -2n, -2n], // -2.5 -> half_even -2
    [1n, 3n, 0n, 1n, 0n, 1n, 0n, 0n, 0n],
    [-1n, 3n, 0n, -1n, -1n, 0n, 0n, 0n, 0n],
    [10n, 5n, 2n, 2n, 2n, 2n, 2n, 2n, 2n],
  ];
  const modes = ['down', 'up', 'floor', 'ceil', 'half_up', 'half_down', 'half_even'];
  for (const [n, d, ...want] of cases) {
    modes.forEach((mode, i) => {
      assert.equal(roundDiv(n, d, mode), want[i], `${n}/${d} ${mode}`);
    });
  }
  assert.throws(() => roundDiv(1n, 2n, 'nearest'), /unknown rounding mode/);
  assert.throws(() => roundDiv(1n, 0n, 'down'), /division by zero/);
  assert.deepEqual(ROUNDING_MODES, modes);
});

test('decRescale moves a scale with an explicit rule', () => {
  assert.equal(decToText(decRescale(decFromText('2.345'), 2n, 'half_up')), '2.35');
  assert.equal(decToText(decRescale(decFromText('2.345'), 2n, 'half_even')), '2.34');
  assert.equal(decToText(decRescale(decFromText('2.345'), 2n, 'down')), '2.34');
  assert.equal(decToText(decRescale(decFromText('-2.345'), 2n, 'floor')), '-2.35');
  assert.equal(decToText(decRescale(decFromText('2'), 3n, 'half_up')), '2.000');
  assert.throws(() => decRescale(decFromText('1'), 39n, 'down'), /scale/);
});

test('safe() turns expected and unexpected errors into Err values', () => {
  const bad = safe(() => { throw new (class extends Error {})('boom'); });
  const r = bad();
  assert.equal(errCode(r), 'std::internal');
  assert.match(r.vals[0].f.message, /boom/);
  const range = safe(() => { throw new RangeError('too big'); })();
  assert.equal(errCode(range), 'std::range');
  assert.equal(isOk(ok(1n)), true);
  assert.equal(isErr(err('x', 'y')), true);
  assert.equal(typeName(undefined), 'unit');
  const src = { $vec: [{ $t: [1n] }] };
  assert.notEqual(cloneValue(src).$vec[0], src.$vec[0]);
});

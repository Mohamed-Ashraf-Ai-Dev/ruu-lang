// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// testing: helpers for writing `ruu test` programs and for checking results.
//
// Two styles, both real:
//
//  - `testing::eq_int(...)` and friends return Result<()>. A failure carries
//    code 'test::failed' and a message with both values, so a program can
//    collect failures and print a report at the end.
//  - `testing::require(...)` raises a language-level trap (the same Trap the
//    interpreter uses for `assert`) when a Result is an Err, which is what the
//    `ruu test` runner reports as a failing test. It never throws a host error.
//
// A trap is thrown on purpose here: `ruu test` already treats a trap as the
// failure of one test, so require() slots into the existing runner.

import { Trap } from '../compiler/interpreter/errors.js';
import { BadArg, safe, ok, err, isOk, isErr, deepEqual, typeName, decToText, isDec } from './values.js';
import { toHex } from '../crypto/util.js';

const label = (v) => (typeof v === 'string' ? v : null);

function show(v) {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v === null) return 'none';
  if (v === undefined) return '()';
  if (v instanceof Uint8Array) return '0x' + toHex(v);
  if (isDec(v)) return decToText(v);
  if (typeof v === 'number') return String(v);
  return showComposite(v);
}

// Anything that is not a scalar is shown the way to_string writes it, so a failure of
// testing::eq over a struct, a Vec or a tuple says what the two values were.
function showComposite(v) {
  if (v === null) return 'none';
  if (v === undefined) return '()';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(1) : String(v);
  if (typeof v !== 'object') return String(v);
  if (v instanceof Uint8Array) return Array.from(v, (x) => x.toString(16).padStart(2, '0')).join('');
  if (v.$secret) return '<secret>';
  if (isDec(v)) return decToText(v);
  if (Array.isArray(v)) return `[${v.map(showComposite).join(', ')}]`;
  if (v.$vec) return `[${v.$vec.map(showComposite).join(', ')}]`;
  if (v.$s) return `${v.$s} { ${Object.entries(v.f).map(([k, x]) => `${k}: ${showComposite(x)}`).join(', ')} }`;
  if (v.$e) return v.vals.length ? `${v.$e}::${v.tag}(${v.vals.map(showComposite).join(', ')})` : `${v.$e}::${v.tag}`;
  if (v.$t) return `(${v.$t.map(showComposite).join(', ')})`;
  return '<value>';
}

function eq(actual, expected, what) {
  if (!deepEqual(actual, expected)) {
    return err('test::failed', `${what}: expected ${show(expected)}, found ${show(actual)}`);
  }
  return ok(undefined);
}

export function register(reg) {
  reg.define('testing::eq_int', 3, safe((actual, expected, what) => {
    if (typeof actual !== 'bigint' || typeof expected !== 'bigint') {
      throw new BadArg('std::bad_arg', 'eq_int needs two integers');
    }
    return eq(actual, expected, label(what) ?? 'eq_int');
  }));
  reg.define('testing::eq_string', 3, safe((actual, expected, what) => {
    if (typeof actual !== 'string' || typeof expected !== 'string') {
      throw new BadArg('std::bad_arg', 'eq_string needs two strings');
    }
    return eq(actual, expected, label(what) ?? 'eq_string');
  }));
  reg.define('testing::eq_bool', 3, safe((actual, expected, what) => {
    if (typeof actual !== 'boolean' || typeof expected !== 'boolean') {
      throw new BadArg('std::bad_arg', 'eq_bool needs two bools');
    }
    return eq(actual, expected, label(what) ?? 'eq_bool');
  }));
  reg.define('testing::eq_bytes', 3, safe((actual, expected, what) => {
    if (!(actual instanceof Uint8Array) || !(expected instanceof Uint8Array)) {
      throw new BadArg('std::bad_arg', 'eq_bytes needs two bytes values');
    }
    return eq(actual, expected, label(what) ?? 'eq_bytes');
  }));
  reg.define('testing::eq_decimal', 3, safe((actual, expected, what) => {
    if (!isDec(actual) || !isDec(expected)) throw new BadArg('std::bad_arg', 'eq_decimal needs two decimals');
    return eq(actual, expected, label(what) ?? 'eq_decimal');
  }));
  reg.define('testing::eq', 3, safe((actual, expected, what) => eq(actual, expected, label(what) ?? 'eq')));
  reg.define('testing::check', 2, safe((cond, what) => {
    if (typeof cond !== 'boolean') throw new BadArg('std::bad_arg', 'check needs a bool');
    return cond ? ok(undefined) : err('test::failed', `${label(what) ?? 'check'}: condition is false`);
  }));
  // A DOCUMENTED NO-OP ON THIS BACKEND, and it is a true statement rather than a stub: an interpreter
  // JsonValue is a host value the collector owns, so there is nothing for a program to reclaim and
  // nothing this function could free. It exists so the same source runs on both backends - on llvm the
  // same call is ruu_std_json_free and it really does reclaim the tree (compiler/backend/llvm.js:19645).
  // Registering the NAME without a body would be the defect, not the fix: the registry test compares
  // registered names against std/signatures.js in both directions, so a name with nothing behind it is
  // exactly what it refuses.
  reg.define('testing::json_free', 1, safe((_v) => undefined));
  reg.define('testing::fail', 1, safe((what) => err('test::failed', label(what) ?? 'failed')));
  reg.define('testing::describe', 1, safe((r) => {
    if (isOk(r)) return 'ok';
    if (isErr(r)) return `${r.vals[0].f.code}: ${r.vals[0].f.message}`;
    throw new BadArg('std::bad_arg', 'describe needs a Result');
  }));
  reg.define('testing::passed', 1, safe((r) => {
    if (!isOk(r) && !isErr(r)) throw new BadArg('std::bad_arg', 'passed needs a Result');
    return isOk(r);
  }));
  // Raises a language trap when the Result is an Err. `ruu test` reports it as
  // the failure of the current test.
  reg.define('testing::require', 2, (r, what) => {
    if (isErr(r)) {
      const detail = r.vals[0].f;
      throw new Trap('test', `${label(what) ?? 'required'}: ${detail.code}: ${detail.message}`);
    }
    if (!isOk(r)) throw new Trap('test', `${label(what) ?? 'required'}: expected a Result value`);
    return undefined;
  });
}

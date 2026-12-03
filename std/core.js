// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// core: value inspection, conversions and the Result helpers.
//
// Everything here is a pure function of its arguments. Fallible conversions
// return Result (see std/values.js for the shape) so Ruu code can match on them.

import {
  BadArg, safe, ok, err, isOk, isErr, isDec, isNone, typeName, cloneValue, deepEqual,
  decToText, I64_MIN, I64_MAX,
} from './values.js';
import { pow10 } from './values.js';

function toInt(v) {
  if (typeof v === 'bigint') {
    if (v < I64_MIN || v > I64_MAX) throw new BadArg('std::overflow', `${v} does not fit in int64`);
    return v;
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new BadArg('std::bad_arg', 'cannot convert a non-finite float to int64');
    const t = BigInt(Math.trunc(v));
    if (t < I64_MIN || t > I64_MAX) throw new BadArg('std::overflow', `${v} does not fit in int64`);
    return t;
  }
  if (isDec(v)) {
    const t = v.u / 10n ** BigInt(v.s);
    if (t < I64_MIN || t > I64_MAX) throw new BadArg('std::overflow', `${decToText(v)} does not fit in int64`);
    return t;
  }
  if (typeof v === 'boolean') return v ? 1n : 0n;
  if (typeof v === 'string') throw new BadArg('std::bad_arg', 'use string::parse_int to read an integer from text');
  throw new BadArg('std::bad_arg', `${typeName(v)} cannot be converted to int64`);
}

function toFloat(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (isDec(v)) return Number(v.u) / Number(pow10(v.s));
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new BadArg('std::bad_arg', `${typeName(v)} cannot be converted to float64`);
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  throw new BadArg('std::bad_arg', `${typeName(v)} cannot be converted to bool`);
}

export function register(reg) {
  reg.define('core::type_name', 1, safe((v) => typeName(v)));
  reg.define('core::clone', 1, safe((v) => cloneValue(v)));
  reg.define('core::equal', 2, safe((a, b) => deepEqual(a, b)));
  reg.define('core::to_int', 1, safe((v) => ok(toInt(v))));
  reg.define('core::to_float', 1, safe((v) => ok(toFloat(v))));
  reg.define('core::to_bool', 1, safe((v) => ok(toBool(v))));

  reg.define('core::ok', 1, safe((v) => ok(v)));
  reg.define('core::err', 2, safe((code, message) => {
    if (typeof code !== 'string') throw new BadArg('std::bad_arg', 'code must be a string');
    if (typeof message !== 'string') throw new BadArg('std::bad_arg', 'message must be a string');
    return err(code, message);
  }));
  reg.define('core::is_ok', 1, safe((r) => {
    if (!isOk(r) && !isErr(r)) throw new BadArg('std::bad_arg', 'expected a Result value');
    return isOk(r);
  }));
  reg.define('core::is_err', 1, safe((r) => {
    if (!isOk(r) && !isErr(r)) throw new BadArg('std::bad_arg', 'expected a Result value');
    return isErr(r);
  }));
  reg.define('core::unwrap_or', 2, safe((r, fallback) => {
    if (!isOk(r) && !isErr(r)) throw new BadArg('std::bad_arg', 'expected a Result value');
    return isOk(r) ? r.vals[0] : fallback;
  }));
  // `match` binds `Result::Err(e)` to the error itself, not to the Result, so both
  // `core::error_code(r)` on a whole Result and `core::error_code(e)` on a bound error
  // have to work - otherwise the bound-error form silently returns a value of the wrong
  // type and prints as an object.
  const errorField = (v, field) => {
    if (isOk(v)) return '';
    if (isErr(v)) return v.vals[0].f[field];
    if (v && typeof v === 'object' && v.$s === 'StdError' && v.f) return v.f[field];
    throw new BadArg('std::bad_arg', 'expected a Result or an error value');
  };
  reg.define('core::error_code', 1, safe((v) => errorField(v, 'code')));
  reg.define('core::error_message', 1, safe((v) => errorField(v, 'message')));
  reg.define('core::is_none', 1, safe((v) => isNone(v)));
  reg.define('core::or_else', 2, safe((v, fallback) => (isNone(v) ? fallback : v)));
}

// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// time: instants as int64 milliseconds since the Unix epoch (UTC).
//
// There is no local-time zone handling here on purpose: a time zone needs a
// database that changes several times a year, and a wrong answer would be
// silent. Everything in this module is UTC, and every format is fixed-width so
// the output can be compared as text.
//
// The representable range is exactly the range the text formats can write
// without changing width: 0000-01-01T00:00:00.000Z to
// 9999-12-31T23:59:59.999Z. An instant outside it is time::out_of_range rather
// than a five- or six-digit year in a format that claims four.

import { BadArg, safe, ok, int64, index } from './values.js';

const MS_PER_DAY = 86400000n;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']; // 1970-01-01 was a Thursday

const pad = (n, w = 2) => String(n).padStart(w, '0');

// The bounds of the four-digit-year range, and the reason format_iso can
// promise a fixed width.
const MIN_MILLIS = -62167219200000n;   // 0000-01-01T00:00:00.000Z
const MAX_MILLIS = 253402300799999n;    // 9999-12-31T23:59:59.999Z

const millis = (v, what = 'instant') => {
  const x = int64(v, 'std::bad_arg', what);
  if (x < MIN_MILLIS || x > MAX_MILLIS) {
    throw new BadArg('time::out_of_range', `${what} is outside the representable range`);
  }
  return x;
};

const dateOf = (ms) => new Date(Number(ms));

function formatIso(ms) {
  const d = dateOf(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}Z`;
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIso(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  const m = ISO_RE.exec(text.trim());
  if (!m) {
    const d = DATE_RE.exec(text.trim());
    if (!d) throw new BadArg('time::bad_format', `"${text}" is not an ISO-8601 instant`);
    const year = Number(d[1]), month = Number(d[2]), day = Number(d[3]);
    if (month < 1 || month > 12) throw new BadArg('time::bad_format', `month ${month} is out of range`);
    if (day < 1 || day > daysInMonth(year, month)) throw new BadArg('time::bad_format', `day ${day} is out of range`);
    return daysFromCivil(year, month, day) * MS_PER_DAY;
  }
  const [, y, mo, da, h, mi, s = '0', frac = '', zone] = m;
  const year = Number(y), month = Number(mo), day = Number(da);
  const hour = Number(h), minute = Number(mi), second = Number(s);
  if (month < 1 || month > 12) throw new BadArg('time::bad_format', `month ${month} is out of range`);
  if (day < 1 || day > daysInMonth(year, month)) throw new BadArg('time::bad_format', `day ${day} is out of range`);
  if (hour > 23 || minute > 59 || second > 59) throw new BadArg('time::bad_format', 'time of day is out of range');
  // An instant is milliseconds. A finer fraction is refused instead of being
  // rounded down, because the caller would never learn that it was lost.
  if (frac.length > 3) throw new BadArg('time::bad_format', 'a fraction finer than a millisecond cannot be represented');
  const msPart = Number((frac + '000').slice(0, 3));
  let offsetMinutes = 0;
  if (zone && zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2)), om = Number(digits.slice(2, 4));
    if (oh > 23 || om > 59) throw new BadArg('time::bad_format', 'time zone offset is out of range');
    offsetMinutes = sign * (oh * 60 + om);
  }
  const base = daysFromCivil(year, month, day) * MS_PER_DAY
    + BigInt(hour * 3600 + minute * 60 + second) * 1000n
    + BigInt(msPart);
  // Per-field checks are not enough: an offset can push a valid date past the
  // representable range, where no format could write it back.
  const instant = base - BigInt(offsetMinutes) * 60000n;
  if (instant < MIN_MILLIS || instant > MAX_MILLIS) throw new BadArg('time::out_of_range', 'instant is outside the representable range');
  return instant;
}

// Howard Hinnant's civil-from-days algorithm, the standard way to turn a date
// into a day count without a Date object (which would bring in local time).
function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return BigInt(era * 146097 + doe - 719468);
}

function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

// A clock that never goes backwards. performance.now() is monotonic by definition and is what
// this uses when the host has it; where it is missing the wall clock is clamped against the last
// value returned, so a clock correction cannot make time::now_monotonic_millis go back either.
// The epoch is unspecified: only differences between two readings mean anything.
let monoLast = 0n;
function monoNow() {
  const raw = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const ms = BigInt(Math.floor(raw));
  if (ms > monoLast) monoLast = ms;
  return monoLast;
}
export function register(reg) {
  reg.define('time::now_millis', 0, safe(() => reg.now()));
  reg.define('time::now_monotonic_millis', 0, safe(() => monoNow()));
  reg.define('time::now_unix', 0, safe(() => reg.now() / 1000n));
  reg.define('time::format_iso', 1, safe((v) => formatIso(millis(v))));
  reg.define('time::parse_iso', 1, safe((s) => ok(parseIso(s))));
  reg.define('time::format_date', 1, safe((v) => {
    const d = dateOf(millis(v));
    return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }));
  reg.define('time::format_time', 1, safe((v) => {
    const d = dateOf(millis(v));
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  }));
  reg.define('time::format_month_name', 1, safe((v) => MONTHS[dateOf(millis(v)).getUTCMonth()]));
  reg.define('time::weekday', 1, safe((v) => {
    // Floor division: -1 ms is still 1969-12-31, which is a Wednesday. Truncating
    // toward zero would put it in day 0 (Thursday).
    const ms = millis(v);
    const q = ms / MS_PER_DAY;
    const days = ms % MS_PER_DAY < 0n ? q - 1n : q;
    const idx = Number(((days % 7n) + 7n) % 7n);
    return WEEKDAYS[idx];
  }));
  reg.define('time::diff_millis', 2, safe((a, b) => millis(a) - millis(b)));
  reg.define('time::add_millis', 2, safe((v, delta) => {
    const base = millis(v);
    const d = int64(delta, 'std::bad_arg', 'delta');
    return ok(millis(base + d));
  }));
  reg.define('time::days_between', 2, safe((a, b) => {
    const diff = millis(a) - millis(b);
    // Floor division toward negative infinity: a positive remainder of hours is dropped, a negative one carries a day.
    const q = diff / MS_PER_DAY;
    const r = diff % MS_PER_DAY;
    return r !== 0n && (diff < 0n) ? q - 1n : q;
  }));
  reg.define('time::is_leap_year', 1, safe((y) => {
    const year = index(y, 'year');
    if (year < 1 || year > 9999) throw new BadArg('time::out_of_range', 'year is out of range');
    return isLeap(year);
  }));
  reg.define('time::days_in_month', 2, safe((y, m) => {
    const year = index(y, 'year'), month = index(m, 'month');
    if (year < 1 || year > 9999) throw new BadArg('time::out_of_range', 'year is out of range');
    if (month < 1 || month > 12) throw new BadArg('time::out_of_range', 'month is out of range');
    return ok(BigInt(daysInMonth(year, month)));
  }));
}

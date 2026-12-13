// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// json: strict RFC 8259 parsing and printing with explicit failures.
//
// The value shape is a small tagged tree, so Ruu code can match on it without
// closures or dynamic objects:
//
//   enum JsonValue { Null, Bool(bool), Int(int64), Float(float64), Str(string),
//                    Arr(JsonArray), Obj(JsonObject) }
//   struct JsonArray  { items: Vec<JsonValue> }
//   struct JsonObject { keys: Vec<string>, vals: Vec<JsonValue> }
//
// Parsing is strict: no comments, no trailing commas, no NaN or Infinity, no
// single quotes. A number that is an integer and fits int64 becomes Int;
// anything with a fraction or an exponent becomes Float; an integer that does
// not fit int64 is Err('json::number_range') rather than a silent rounding.
// Duplicate object keys are rejected, because keeping both would make a
// round-trip change the document.
//
// Printing writes a float with a ".0" when it is integral, so that
// parse(stringify(v)) gives back the same kind of number.

import { BadArg, safe, ok, index, int64, isDec, decToText, I64_MIN, I64_MAX } from './values.js';

const MAX_DEPTH = 200;

const J = {
  null: () => ({ $e: 'JsonValue', tag: 'Null', vals: [] }),
  bool: (b) => ({ $e: 'JsonValue', tag: 'Bool', vals: [b] }),
  int: (i) => ({ $e: 'JsonValue', tag: 'Int', vals: [i] }),
  // A Float keeps the number's exact source text as a second, hidden value so a decimal
  // survives a parse and a print. Matching `Float(x)` still sees only the float64.
  float: (f, raw) => ({ $e: 'JsonValue', tag: 'Float', vals: raw === undefined ? [f] : [f, raw] }),
  str: (s) => ({ $e: 'JsonValue', tag: 'Str', vals: [s] }),
  arr: (items) => ({ $e: 'JsonValue', tag: 'Arr', vals: [{ $s: 'JsonArray', f: { items: { $vec: items } } }] }),
  obj: (keys, vals) => ({ $e: 'JsonValue', tag: 'Obj', vals: [{ $s: 'JsonObject', f: { keys: { $vec: keys }, vals: { $vec: vals } } }] }),
};

class ParseFail extends Error {
  constructor(message, at) {
    super(`${message} at offset ${at}`);
    this.at = at;
  }
}

function parse(text) {
  if (typeof text !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
  let i = 0;
  const n = text.length;
  const fail = (msg) => { throw new ParseFail(msg, i); };

  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++; };

  function value(depth) {
    if (depth > MAX_DEPTH) fail('document is nested too deeply');
    ws();
    if (i >= n) fail('unexpected end of input');
    const c = text[i];
    if (c === '{') return object(depth);
    if (c === '[') return array(depth);
    if (c === '"') return J.str(string());
    if (c === 't') { literal('true'); return J.bool(true); }
    if (c === 'f') { literal('false'); return J.bool(false); }
    if (c === 'n') { literal('null'); return J.null(); }
    if (c === '-' || (c >= '0' && c <= '9')) return number();
    fail(`unexpected character ${JSON.stringify(c)}`);
  }

  function literal(word) {
    if (text.startsWith(word, i)) { i += word.length; return; }
    fail(`expected "${word}"`);
  }

  function object(depth) {
    i++; // {
    const keys = [], vals = [];
    const seen = new Set();
    ws();
    if (text[i] === '}') { i++; return J.obj(keys, vals); }
    for (;;) {
      ws();
      if (text[i] !== '"') fail('expected a string key');
      const k = string();
      if (seen.has(k)) fail(`duplicate key ${JSON.stringify(k)}`);
      seen.add(k);
      ws();
      if (text[i] !== ':') fail('expected ":"');
      i++;
      keys.push(k);
      vals.push(value(depth + 1));
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === '}') { i++; return J.obj(keys, vals); }
      fail('expected "," or "}"');
    }
  }

  function array(depth) {
    i++; // [
    const items = [];
    ws();
    if (text[i] === ']') { i++; return J.arr(items); }
    for (;;) {
      items.push(value(depth + 1));
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ']') { i++; return J.arr(items); }
      fail('expected "," or "]"');
    }
  }

  function string() {
    i++; // opening quote
    let out = '';
    for (;;) {
      if (i >= n) fail('unterminated string');
      const c = text[i];
      if (c === '"') { i++; return out; }
      if (c === '\\') {
        i++;
        const e = text[i];
        if (e === undefined) fail('unterminated escape');
        if (e === '"' || e === '\\' || e === '/') { out += e; i++; continue; }
        if (e === 'b') { out += '\b'; i++; continue; }
        if (e === 'f') { out += '\f'; i++; continue; }
        if (e === 'n') { out += '\n'; i++; continue; }
        if (e === 'r') { out += '\r'; i++; continue; }
        if (e === 't') { out += '\t'; i++; continue; }
        if (e === 'u') {
          const hex = text.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('bad \\u escape');
          // A \u0000 escape is a NUL character, and a Ruu string cannot hold one: it is
          // NUL-terminated on every compiled backend, so accepting it here would produce a string the
          // other three runtimes cannot represent. The llvm parser refused it and this one accepted
          // it, which is the same one-rule-three-behaviours shape binary::to_utf8 had.
          const cp = parseInt(hex, 16);
          if (cp === 0) fail('a NUL character cannot be stored in a string');
          out += String.fromCharCode(cp);
          i += 5;
          continue;
        }
        fail(`unknown escape \\${e}`);
      }
      if (c.charCodeAt(0) < 0x20) fail('raw control character in string');
      out += c;
      i++;
    }
  }

  function number() {
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else if (text[i] >= '1' && text[i] <= '9') { while (text[i] >= '0' && text[i] <= '9') i++; }
    else fail('bad number');
    let isFloat = false;
    if (text[i] === '.') {
      isFloat = true; i++;
      if (!(text[i] >= '0' && text[i] <= '9')) fail('a fraction needs digits after "."');
      while (text[i] >= '0' && text[i] <= '9') i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      isFloat = true; i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (!(text[i] >= '0' && text[i] <= '9')) fail('an exponent needs digits');
      while (text[i] >= '0' && text[i] <= '9') i++;
    }
    const raw = text.slice(start, i);
    if (isFloat) {
      const f = Number(raw);
      if (!Number.isFinite(f)) fail('number is not finite');
      return J.float(f, keepRaw(raw, f) ? raw : undefined);
    }
    const v = BigInt(raw);
    if (v < I64_MIN || v > I64_MAX) fail('integer does not fit in int64');
    return J.int(v);
  }

  const out = value(0);
  ws();
  if (i !== n) fail('trailing content after the document');
  return out;
}

// ---------------------------------------------------------------- printing

const ESCAPES = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

function quote(s) {
  let out = '"';
  for (const ch of s) {
    if (ESCAPES[ch]) { out += ESCAPES[ch]; continue; }
    const cp = ch.codePointAt(0);
    if (cp < 0x20) { out += '\\u' + cp.toString(16).padStart(4, '0'); continue; }
    if (cp >= 0xd800 && cp <= 0xdfff) { out += '\\u' + cp.toString(16).padStart(4, '0'); continue; }
    out += ch;
  }
  return out + '"';
}

function write(v, pretty, indent, depth) {
  const pad = pretty ? ' '.repeat(indent * depth) : '';
  const padIn = pretty ? ' '.repeat(indent * (depth + 1)) : '';
  const nl = pretty ? '\n' : '';
  const colon = pretty ? ': ' : ':';
  switch (v.tag) {
    case 'Null': return 'null';
    case 'Bool': return v.vals[0] ? 'true' : 'false';
    case 'Int': return v.vals[0].toString();
    case 'Float': {
      const f = v.vals[0];
      if (!Number.isFinite(f)) throw new BadArg('json::bad_float', 'a JSON float must be finite');
      if (typeof v.vals[1] === 'string') return v.vals[1];
      // String(f) is already valid JSON for every finite double. The ".0" only
      // keeps an integral float a float on the way back, so it is added only to
      // a plain decimal form: "1e+21" must stay "1e+21", not "1e+21.0".
      const text = String(f);
      return /[.eE]/.test(text) ? text : `${text}.0`;
    }
    case 'Str': return quote(v.vals[0]);
    case 'Arr': {
      const items = v.vals[0].f.items.$vec;
      if (!items.length) return '[]';
      const body = items.map((x) => padIn + write(x, pretty, indent, depth + 1)).join(',' + nl);
      return `[${nl}${body}${nl}${pad}]`;
    }
    case 'Obj': {
      const keys = v.vals[0].f.keys.$vec, vals = v.vals[0].f.vals.$vec;
      if (!keys.length) return '{}';
      const body = keys.map((k, i2) => `${padIn}${quote(k)}${colon}${write(vals[i2], pretty, indent, depth + 1)}`).join(',' + nl);
      return `{${nl}${body}${nl}${pad}}`;
    }
    default:
      throw new BadArg('json::bad_value', `not a JsonValue: tag ${String(v && v.tag)}`);
  }
}

const isJson = (v) => !!v && typeof v === 'object' && v.$e === 'JsonValue';


// A JSON number's text as an exact decimal: "79.93", "-0.50", "1.5e2" and "3E-2" all work.
// A result with more than 38 fractional digits is an error, never a rounding.
function jsonNumToDec(raw) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!m) throw new BadArg('json::bad_value', `"${raw}" is not a JSON number`);
  const frac = m[3] || '';
  let scale = frac.length - Number(m[4] || 0);
  let digits = m[2] + frac;
  if (scale < 0) { digits += '0'.repeat(-scale); scale = 0; }
  if (scale > 38) throw new BadArg('json::bad_decimal', 'the number has more than 38 fractional digits');
  if (digits.length > 200) throw new BadArg('json::bad_decimal', 'the number has too many digits');
  const u = BigInt(digits);
  return { d: true, u: m[1] === '-' ? -u : u, s: scale, m: false };
}

// The source text is kept only when the float64 alone would lose something: a trailing zero
// ("79.50") or digits a double cannot hold. A plain "1.5e3" prints as before.
function keepRaw(raw, f) {
  // Fast path: when the double prints back to the exact source text, nothing
  // would be lost, so the exact decimal comparison is skipped.
  if (String(f) === raw) return false;
  try {
    const a = jsonNumToDec(raw);
    const b = jsonNumToDec(String(f));
    return a.u !== b.u || a.s !== b.s;
  } catch { return true; }
}

function checkJson(v) {
  if (!isJson(v)) throw new BadArg('json::bad_value', 'expected a JsonValue');
  return v;
}

const kindOf = (v) => {
  switch (checkJson(v).tag) {
    case 'Null': return 'null';
    case 'Bool': return 'bool';
    case 'Int': return 'int';
    case 'Float': return 'float';
    case 'Str': return 'string';
    case 'Arr': return 'array';
    case 'Obj': return 'object';
    default: throw new BadArg('json::bad_value', `unknown JsonValue tag ${v.tag}`);
  }
};

const expect = (v, tag, what) => {
  checkJson(v);
  if (v.tag !== tag) throw new BadArg('json::wrong_type', `expected ${what}, found ${kindOf(v)}`);
  return v.vals[0];
};

export function register(reg) {
  reg.define('json::parse', 1, safe((s) => {
    try {
      return ok(parse(s));
    } catch (e) {
      // A syntax error is a bad argument, not a bug in the library.
      if (e instanceof ParseFail) throw new BadArg('json::bad_value', e.message);
      throw e;
    }
  }));
  reg.define('json::stringify', 1, safe((v) => ok(write(checkJson(v), false, 0, 0))));
  reg.define('json::stringify_pretty', 2, safe((v, indent) => {
    const n = index(indent, 'indent'); // index() already refuses a negative
    if (n > 8) throw new BadArg('std::bad_arg', 'indent must be 0..8');
    return ok(write(checkJson(v), true, n, 0));
  }));
  reg.define('json::kind', 1, safe((v) => kindOf(v)));

  reg.define('json::null', 0, safe(() => J.null()));
  reg.define('json::bool', 1, safe((b) => {
    if (typeof b !== 'boolean') throw new BadArg('std::bad_arg', 'value must be a bool');
    return J.bool(b);
  }));
  reg.define('json::int', 1, safe((v) => J.int(int64(v))));
  reg.define('json::float', 1, safe((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new BadArg('std::bad_arg', 'value must be a finite float64');
    return J.float(v);
  }));
  reg.define('json::decimal', 1, safe((d) => {
    if (!isDec(d)) throw new BadArg('std::bad_arg', 'value must be a decimal');
    const text = decToText(d);
    return J.float(Number(text), text);
  }));
  reg.define('json::str', 1, safe((s) => {
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'value must be a string');
    return J.str(s);
  }));
  reg.define('json::arr', 1, safe((items) => {
    const list = items && items.$vec ? items.$vec : Array.isArray(items) ? items : null;
    if (!list) throw new BadArg('std::bad_arg', 'json::arr needs a Vec<JsonValue>');
    list.forEach(checkJson);
    return J.arr(list.slice());
  }));
  reg.define('json::obj', 2, safe((keys, vals) => {
    const ks = keys && keys.$vec ? keys.$vec : null;
    const vs = vals && vals.$vec ? vals.$vec : null;
    if (!ks || !vs) throw new BadArg('std::bad_arg', 'json::obj needs two Vec values');
    if (ks.length !== vs.length) throw new BadArg('json::bad_value', 'keys and values have different lengths');
    const seen = new Set();
    ks.forEach((k) => {
      if (typeof k !== 'string') throw new BadArg('std::bad_arg', 'object keys must be strings');
      if (seen.has(k)) throw new BadArg('json::bad_value', `duplicate key ${JSON.stringify(k)}`);
      seen.add(k);
    });
    vs.forEach(checkJson);
    return J.obj(ks.slice(), vs.slice());
  }));

  reg.define('json::as_int', 1, safe((v) => ok(expect(v, 'Int', 'an integer'))) );
  reg.define('json::as_float', 1, safe((v) => {
    checkJson(v);
    if (v.tag === 'Float') return ok(v.vals[0]);
    if (v.tag === 'Int') return ok(Number(v.vals[0]));
    throw new BadArg('json::wrong_type', `expected a number, found ${kindOf(v)}`);
  }));
  reg.define('json::as_decimal', 1, safe((v) => {
    checkJson(v);
    if (v.tag === 'Int') return ok({ d: true, u: v.vals[0], s: 0, m: false });
    if (v.tag === 'Float') return ok(jsonNumToDec(typeof v.vals[1] === 'string' ? v.vals[1] : String(v.vals[0])));
    throw new BadArg('json::wrong_type', `expected a number, found ${kindOf(v)}`);
  }));
  reg.define('json::as_string', 1, safe((v) => ok(expect(v, 'Str', 'a string'))));
  reg.define('json::as_bool', 1, safe((v) => ok(expect(v, 'Bool', 'a bool'))));
  reg.define('json::array_len', 1, safe((v) => {
    const a = expect(v, 'Arr', 'an array');
    return ok(BigInt(a.f.items.$vec.length));
  }));
  reg.define('json::object_len', 1, safe((v) => {
    const o = expect(v, 'Obj', 'an object');
    return ok(BigInt(o.f.keys.$vec.length));
  }));
  reg.define('json::object_keys', 1, safe((v) => {
    const o = expect(v, 'Obj', 'an object');
    return ok({ $vec: o.f.keys.$vec.slice() });
  }));
  reg.define('json::get', 2, safe((v, key) => {
    const o = expect(v, 'Obj', 'an object');
    if (typeof key !== 'string') throw new BadArg('std::bad_arg', 'key must be a string');
    const at = o.f.keys.$vec.indexOf(key);
    return at < 0 ? null : o.f.vals.$vec[at];
  }));
  reg.define('json::at', 2, safe((v, i) => {
    const a = expect(v, 'Arr', 'an array');
    const at = index(i);
    const items = a.f.items.$vec;
    return at >= items.length ? null : items[at];
  }));
  reg.define('json::is_null', 1, safe((v) => checkJson(v).tag === 'Null'));
}

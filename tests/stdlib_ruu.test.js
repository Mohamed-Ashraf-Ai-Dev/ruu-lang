import test from 'node:test';
import assert from 'node:assert/strict';
import { runSource, loadFile, runFile } from '../compiler/interpreter/interpreter.js';
import { checkSource } from '../compiler/semantic/checker.js';
import { STD } from '../compiler/semantic/stdlib.js';
import { PRELUDE_ITEMS } from '../compiler/semantic/prelude.js';

// These tests are the only proof that the std/ signatures, the registry implementations and
// the prelude line up: every one of them is Ruu source calling the standard library.

const run = (src) => { const out = []; runSource(src, { out: (s) => out.push(s) }); return out; };
const main = (body) => `fn main() { ${body} }`;
const errors = (src) => checkSource(src).diagnostics.filter((d) => d.severity === 'error');

test('the prelude declares the types the signatures name', () => {
  const names = PRELUDE_ITEMS.map((it) => it.name);
  for (const want of ['StdError', 'Result', 'JsonValue', 'JsonArray', 'JsonObject', 'Map', 'StrSet']) {
    assert.ok(names.includes(want), `prelude declares ${want}`);
  }
});

test('the signature table carries the std modules as well as crypto', () => {
  assert.ok(STD['math::abs_int']);
  assert.ok(STD['string::contains']);
  assert.ok(STD['json::int']);
  assert.ok(STD['crypto::sha256']);
});

test('math:: returns a Result and a program can match on it', () => {
  assert.deepEqual(run(main(`
    let r: Result<int64> = math::abs_int(-4);
    match r {
      Result::Ok(v) => { print(to_string(v)); }
      Result::Err(e) => { print(e.code); }
    }
  `)), ['4']);
});

test('string:: functions work from Ruu source', () => {
  assert.deepEqual(run(main(`
    print(to_string(string::contains("hello", "ell")));
    print(to_string(string::char_len("héllo")));
    var parts: Vec<string> = Vec::new();
    parts.push("a"); parts.push("b");
    print(string::join(parts, "-"));
  `)), ['true', '5', 'a-b']);
});

test('json:: builds and inspects a JsonValue from Ruu source', () => {
  assert.deepEqual(run(main(`
    print(json::kind(json::int(7)));
    let v: JsonValue = json::int(41);
    let r: Result<int64> = json::as_int(v);
    match r {
      Result::Ok(n) => { print(to_string(n + 1)); }
      Result::Err(e) => { print(e.code); }
    }
  `)), ['int', '42']);
});

test('an error from the library arrives as Result::Err, not as a trap', () => {
  const out = run(main(`
    let r: Result<int64> = json::as_int(json::bool(true));
    match r {
      Result::Ok(n) => { print("unexpected"); }
      Result::Err(e) => { print(e.code); }
    }
  `));
  assert.equal(out.length, 1);
  assert.notEqual(out[0], 'unexpected');
});

test('a program that declares its own Result keeps it', () => {
  const src = `
enum Result<T> { Fine(T), Bad(string) }
fn main() {
  let r: Result<int32> = Result::Fine(7);
  match r {
    Result::Fine(v) => { print(to_string(v)); }
    Result::Bad(m) => { print(m); }
  }
}`;
  assert.deepEqual(errors(src), []);
  assert.deepEqual(run(src), ['7']);
});

test('the prelude does not break a program that never mentions it', () => {
  assert.deepEqual(run(main('print(to_string(1 + 1));')), ['2']);
});

test('an example that uses the library runs end to end through loadFile', () => {
  const r = loadFile('examples/textstats.ruu');
  assert.equal(r.ok, true, r.diagnostics.map((d) => d.message).join('; '));
  const out = [];
  runFile('examples/textstats.ruu', { out: (s) => out.push(s) });
  assert.ok(out.length > 0, 'the program printed something');
});

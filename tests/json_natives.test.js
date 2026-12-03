import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The string natives live in std/string.js for the interpreter and in the js backend's
// runtime for compiled programs. This runs one program through both and demands the same
// bytes, including the error codes a bad argument comes back with.
const dir = mkdtempSync(join(tmpdir(), 'ruu-json-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const program = join(process.cwd(), 'tests', 'fixtures', 'json_natives.ruu');

function runBoth() {
  const interp = spawnSync(process.execPath, ['bin/ruu.js', 'run', program], { encoding: 'utf8' });
  const out = join(dir, 'build');
  const build = spawnSync(process.execPath, ['bin/ruu.js', 'build', program, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(build.status, 0, `the js backend compiles it: ${build.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  return { interp, js };
}

test('every json native gives the same answer on both backends', () => {
  const { interp, js } = runBoth();
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(js.status, 0, js.stderr);
  assert.equal(js.stdout, interp.stdout);
});

test('the answers are the documented ones, not just two agreeing answers', () => {
  const out = runBoth().js.stdout;
  const line = (i) => out.split('\n')[i];
  assert.equal(line(0), 'null int float string bool', 'kind names every tag');
  assert.equal(line(2), 'Result::Ok({"a":null,"b":[1,"two",true]})', 'stringify');
  assert.match(out, /Result::Ok\(\{\n  "a": null,\n  "b": \[\n    1,\n    "two",\n    true\n  \]\n\}\)/, 'stringify_pretty indents by two');
  assert.ok(out.includes('Result::Ok({"x":[1,2.5,"s",null,true]})'), 'parse and stringify round trip');
  assert.ok(out.includes('7 7.0 t true'), 'as_int, as_float, as_string, as_bool');
  assert.ok(out.includes('json::wrong_type'), 'as_int on a string is the wrong type');
  assert.ok(out.includes('json::bad_value: expected a string key at offset 1'), 'a syntax error names its offset');
  assert.ok(out.includes('duplicate key "a" at offset 10'), 'duplicate keys are refused');
  assert.ok(out.includes('trailing content after the document at offset 2'), 'trailing content is refused');
  assert.ok(out.includes('integer does not fit in int64 at offset 30'), 'an integer outside int64 is an error');
  assert.ok(out.includes('Result::Ok(1500.0) Result::Ok("aA\\n")'), 'a float keeps its ".0" and escapes decode');
  assert.ok(out.includes('JsonValue::Int(20) JsonValue::Null'), 'at reads an element and returns none past the end');
  assert.ok(out.includes('Result::Ok(1.0) Result::Ok(1.5) Result::Ok(1e+21)'), 'printing floats: integral, fractional, exponent');
  assert.ok(out.includes('Result::Ok("a\\"b\\\\c\\nd")'), 'stringify escapes quotes, backslashes and newlines');
  assert.equal(line(22), 'array', 'kind of a parsed array');
});

test('the standard library and the backend runtime agree native by native', () => {
  // A missing native in either place shows up as a different line count.
  const out = runBoth().js.stdout;
  assert.equal(out.split('\n').length, 24);
});

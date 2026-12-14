// A clone of an enum must not share an owned payload with the original. A string payload is a `ptr`
// in its slot but not an aggregate, so the clone generator skipped it and copied the pointer: every
// enum holding a string - JsonValue::Str, and every Result<string> from fs::read_text, string::trim or
// net::http_get - handed two owners one block, and a drop on either would have been a double free.
// The fixture is a plain user enum, so this fails for the generator and not for JsonValue specifically.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'enumclone-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function cloneOf(src, fnName) {
  const d = mkdtempSync(join(dir, 'b-'));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const at = ir.indexOf(`define ptr @${fnName}(`);
  assert.ok(at > 0, `${fnName} was not generated:\n${ir.slice(0, 400)}`);
  return ir.slice(at, ir.indexOf('\n}', at));
}

test('a user enum with a string payload deep-copies it', { timeout: 300000 }, () => {
  const body = cloneOf(
    'enum E { A(string), B }\n' +
    'fn show(e: E) -> int64 {\n' +
    '  match e {\n' +
    '    A(s) => { return string::byte_len(s) as int64; }\n' +
    '    B => { return 0; }\n' +
    '  }\n' +
    '}\n' +
    'fn main() { let e = E::A(to_string(41)); print(to_string(show(e) + show(e))); }\n',
    'ruuh_clone_enum$3aE');
  assert.match(body, /icmp eq i64 %\w+, 0/, 'the clone has no branch for the string variant at all');
  assert.match(body, /call ptr @ruu_rt_str_dup\(/, 'the clone copies the string POINTER: two copies share one block');
});

test('a cloned JsonValue deep-copies its Str payload', { timeout: 300000 }, () => {
  const body = cloneOf(readFileSync(join(root, 'tests/enum-clone-string-payload/json_value_str.ruu'), 'utf8'), 'ruuh_clone_enum$3aJsonValue');
  assert.match(body, /icmp eq i64 %\w+, 4/, 'the clone has no branch for tag 4 (Str)');
  assert.match(body, /call ptr @ruu_rt_str_dup\(/, 'the clone copies the Str pointer: two JsonValues share one block');
});

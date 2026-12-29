// json::str is the one string-taking native that is not a read: it KEEPS the text in the JsonValue it
// returns. In the llvm backend that was the caller's pointer (`js_new(4, (int64_t)(intptr_t)s)`), so a
// JsonValue built from a temporary held a block that died with the statement, while the interpreter
// wraps a string value and cannot dangle. Measured, not argued: with a temporary `json::str` row added
// to STRING_PARAM_READS in a scratch tree - so the compiler frees the argument right after the call -
// the fixture below printed "\u0004" three times under MALLOC_PERTURB_=165 before this fix, and prints
// 0, 1, 2 after it. The payload is now a copy, which is the contract the interpreter already had.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/json-str-owns-text/str_from_temp.ruu');
const dir = mkdtempSync(join(tmpdir(), 'jsonstr-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the llvm runtime copies the text instead of keeping the caller pointer', () => {
  const src = readFileSync(join(root, 'compiler/backend/llvm.js'), 'utf8');
  const def = src.match(/char\* ruu_std_json_str\(const char\* s\) \{[^\n]*\}/);
  assert.ok(def, 'ruu_std_json_str is not defined where this test expects it');
  assert.match(def[0], /js_str_dup\(s\)/, 'json::str stores the caller pointer again: a JsonValue built from a temporary would read a freed block');
  assert.doesNotMatch(def[0], /intptr_t\)s\)/, 'json::str stores the caller pointer again');
});

test('a JsonValue made from a temporary reads back the same on both backends', { timeout: 300000 }, () => {
  const want = ['"0"', '"1"', '"2"'];
  const interp = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', fixture], { encoding: 'utf8' });
  assert.equal(interp.status, 0, `interpreter run failed: ${interp.stderr}`);
  assert.deepEqual(interp.stdout.trim().split('\n'), want, 'interpreter');

  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stderr}`);
  const run = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: '165' } });
  assert.equal(run.status, 0, `llvm program failed: ${run.stderr}`);
  assert.deepEqual(run.stdout.trim().split('\n'), want, 'llvm');
});

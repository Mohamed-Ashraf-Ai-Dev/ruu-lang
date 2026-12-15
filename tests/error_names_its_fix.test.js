// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Three errors a beginner meets first, each of which used to state a fact and leave the reader to
// find the action. The rule they are held to: the sentence contains what the reader would do next.
// A message that only says what is wrong sends the reader to the source; these three say which
// function to define, which conversion to apply, or how to pass one value where two arrived.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-error-fix-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const check = (name, src) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'check', file], { encoding: 'utf8' });
  return r.stderr.split('\n')[0];
};

test('an unknown name says how to supply it', () => {
  const line = check('unknown', 'fn main() {\n  print(greet("world"));\n}\n');
  assert.match(line, /error\[E0100\]: unknown name 'greet'/);
  assert.match(line, /define it with `fn greet\(\.\.\.\)`, import the module that provides it, or check the spelling/);
});

test('a suggestion is the fix, and it is not buried under a second one', () => {
  const line = check('suggest', 'fn add(a: int32) -> int32 { return a + b; }\nfn main() { print(to_string(add(1))); }\n');
  assert.match(line, /unknown name 'b' \(did you mean 'a'\?\)/);
  assert.doesNotMatch(line, /define it with/);
});

test('text against a number names both conversions', () => {
  const line = check('join', 'fn main() {\n  let s = "abc";\n  print(s + 1);\n}\n');
  assert.match(line, /operator '\+' cannot be applied to string and int32/);
  assert.match(line, /convert the number with `to_string\(x\)` to join text, or parse the text with `string::parse_int\(s\)` to do arithmetic/);
});

test('too many arguments says how to pass one value', () => {
  const line = check('arity', 'fn main() {\n  print("a", "b");\n}\n');
  assert.match(line, /expected 1 argument\(s\), found 2/);
  assert.match(line, /this takes one value: join with `\+` or use a "\{a\} \{b\}" format string/);
});

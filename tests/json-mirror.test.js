import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The json implementation exists twice on purpose. std/json.js is what the
// interpreter registers; compiler/backend/runtime.js carries a copy because a
// built js artifact cannot import the std module tree. Two copies of the same
// feature drift silently, and a program then gets different answers from
// `ruu run` and from a compiled artifact, so this test compares the two.
//
// It fails when either copy is edited and the other is not, and names both
// files in the message. Cosmetic differences are tolerated: comment-only lines
// and blank lines are dropped, and the runtime copy's private names are mapped
// onto the std names below.
const ROOT = process.cwd();
const STD_PATH = join(ROOT, 'std', 'json.js');
const RUNTIME_PATH = join(ROOT, 'compiler', 'backend', 'runtime.js');

// runtime name -> std name, for the names the runtime copy has to spell
// differently because they would collide with the rest of the runtime.
const RENAMES = [
  ['JSON_MAX_DEPTH', 'MAX_DEPTH'],
  ['JsonFail', 'ParseFail'],
  ['jsonParse', 'parse'],
  ['JSON_ESCAPES', 'ESCAPES'],
  ['jsonQuote', 'quote'],
  ['jsonWrite', 'write'],
  ['isJsonValue', 'isJson'],
  ['checkJsonValue', 'checkJson'],
  ['jsonKind', 'kindOf'],
  ['expectJson', 'expect'],
];

function lines(path) {
  return readFileSync(path, 'utf8').split('\n');
}

// The region that both files must share: from the depth constant through the
// end of the value helpers, stopping where each file starts its own native
// registration (std: register(), runtime: the `json` table).
function extract(path, startPrefix, stopPrefix) {
  const src = lines(path);
  const start = src.findIndex((l) => l.startsWith(startPrefix));
  assert.notEqual(start, -1, `${path}: could not find the json implementation start ("${startPrefix}"); if the json code moved, update this test rather than deleting it`);
  const stop = src.findIndex((l, i) => i > start && l.startsWith(stopPrefix));
  assert.notEqual(stop, -1, `${path}: could not find the json implementation end ("${stopPrefix}"); if the json code moved, update this test rather than deleting it`);
  return src.slice(start, stop);
}

function normalize(src, renames) {
  const out = [];
  for (const raw of src) {
    const line = raw.replace(/\s+$/, '').trim();
    if (line === '' || line.startsWith('//')) continue;
    let mapped = line;
    for (const [from, to] of renames) {
      mapped = mapped.replace(new RegExp(`\\b${from}\\b`, 'g'), to);
    }
    out.push(mapped);
  }
  return out;
}

test('std/json.js and the runtime copy of json are the same implementation', () => {
  const stdCore = normalize(extract(STD_PATH, 'const MAX_DEPTH = 200;', 'export function register'), []);
  const runtimeCore = normalize(extract(RUNTIME_PATH, 'const JSON_MAX_DEPTH = 200;', 'const json = {'), RENAMES);

  assert.ok(stdCore.length > 100, `std/json.js: the extracted json implementation is only ${stdCore.length} code lines, which looks wrong`);
  assert.ok(runtimeCore.length > 100, `${RUNTIME_PATH}: the extracted json implementation is only ${runtimeCore.length} code lines, which looks wrong`);

  const n = Math.max(stdCore.length, runtimeCore.length);
  for (let i = 0; i < n; i++) {
    if (stdCore[i] !== runtimeCore[i]) {
      assert.fail(
        `the two copies of json have drifted at code line ${i + 1} of the implementation\n` +
          `  ${STD_PATH}\n      ${stdCore[i] ?? '(missing)'}\n` +
          `  ${RUNTIME_PATH}\n      ${runtimeCore[i] ?? '(missing)'}\n` +
          'Edit both files (std/json.js is the reference) or neither.',
      );
    }
  }
});

test('std/json.js and the runtime copy register the same json natives', () => {
  const stdNames = [...readFileSync(STD_PATH, 'utf8').matchAll(/reg\.define\('(json::[a-z_]+)'/g)].map((m) => m[1]);
  const runtimeNames = [...readFileSync(RUNTIME_PATH, 'utf8').matchAll(/'(json::[a-z_]+)':/g)].map((m) => m[1]);
  assert.ok(stdNames.length > 20, `std/json.js: found only ${stdNames.length} json natives, which looks wrong`);
  assert.ok(runtimeNames.length > 20, `${RUNTIME_PATH}: found only ${runtimeNames.length} json natives, which looks wrong`);
  const missingInRuntime = stdNames.filter((n) => !runtimeNames.includes(n));
  const missingInStd = runtimeNames.filter((n) => !stdNames.includes(n));
  assert.deepEqual(
    { missingInRuntime, missingInStd },
    { missingInRuntime: [], missingInStd: [] },
    `the json native lists differ\n  only in ${STD_PATH}: ${missingInRuntime.join(', ') || '(none)'}\n  only in ${RUNTIME_PATH}: ${missingInStd.join(', ') || '(none)'}`,
  );
});
